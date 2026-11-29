/* Fixed-noise, decision-directed Wiener filtering after Butterworth.
 * No noise update, additional output gain, normalization or clipping.
 * Periodic Hann 512, hop 256, centered zero extension, padded final frame.
 * Noise: 24 complete frames starting at sample 800, strictly before 7200.
 * gamma=P/(mu*N); xi=max(gamma-1,0) initially, then
 * xi=.98*previous_G^2*previous_P/(mu*N)+.02*max(gamma-1,0).
 * G=max(.05,xi/(1+xi)); previous values are unsmoothed STFT power/gain.
 */
#if !defined(WIENER_NOISE_WEIGHT) || !defined(WIENER_ID)
#error "Compile a fixed Wiener candidate source, not this shared engine directly"
#endif
#include <fcntl.h>
#include <io.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#define FFT_SIZE 512
#define HOP 256
#define BINS 257
typedef struct { double r, i; } Complex;
static void fail(const char *message) { fprintf(stderr,"Wiener failed: %s\n",message); exit(1); }
static unsigned u16(const unsigned char *p) { return p[0] | ((unsigned)p[1]<<8); }
static uint32_t u32(const unsigned char *p) { return u16(p) | ((uint32_t)u16(p+2)<<16); }
static void exact(FILE *f,unsigned char *p,size_t n) { if(fread(p,1,n,f)!=n) fail("truncated WAV"); }
static void put16(FILE *f,unsigned v) { fputc(v&255,f); fputc((v>>8)&255,f); }
static void put32(FILE *f,uint32_t v) { put16(f,v&65535); put16(f,v>>16); }

/* Double precision radix-2 FFT; inverse is normalized by 512. */
static void fft(Complex *x,int inverse) {
    int i,j=0,k,size;
    for(i=1;i<FFT_SIZE;i++) {
        int bit=FFT_SIZE>>1;
        for(;j&bit;bit>>=1) j^=bit;
        j^=bit;
        if(i<j) { Complex t=x[i]; x[i]=x[j]; x[j]=t; }
    }
    for(size=2;size<=FFT_SIZE;size*=2) {
        for(k=0;k<size/2;k++) {
            double angle=(inverse?2.0:-2.0)*acos(-1.0)*k/size;
            double wr=cos(angle),wi=sin(angle);
            for(i=k;i<FFT_SIZE;i+=size) {
                int b=i+size/2;
                double tr=wr*x[b].r-wi*x[b].i,ti=wr*x[b].i+wi*x[b].r;
                x[b].r=x[i].r-tr; x[b].i=x[i].i-ti;
                x[i].r+=tr; x[i].i+=ti;
            }
        }
    }
    if(inverse) for(i=0;i<FFT_SIZE;i++) { x[i].r/=FFT_SIZE; x[i].i/=FFT_SIZE; }
}

int main(int argc,char **argv) {
    const char *input=NULL,*output=NULL;
    int measure=0,format=0,i,j,fd;
    FILE *file;
    unsigned char header[16];
    long length,offset=-1;
    uint32_t bytes=0,count,index,overflows=0;
    size_t frame,frames;
    double *x,*z,*norm,window[FFT_SIZE],noise[BINS]={0},previous_gain[BINS]={0},previous_power[BINS]={0};
    double input_peak=0,output_peak=0,window_sum=0;
    Complex spectrum[FFT_SIZE];
    for(i=1;i<argc;i++) {
        if(!strcmp(argv[i],"--input") && i+1<argc && !input) input=argv[++i];
        else if(!strcmp(argv[i],"--output") && i+1<argc && !output) output=argv[++i];
        else if(!strcmp(argv[i],"--measure-only") && !measure) measure=1;
        else fail("expected --input WAV --output NEW.wav, or --input WAV --measure-only");
    }
    if(!input || (measure?output!=NULL:output==NULL) || (output&&!strcmp(input,output))) fail("invalid input/output options");
    file=fopen(input,"rb"); if(!file) fail("cannot open input");
    if(fseek(file,0,SEEK_END) || (length=ftell(file))<12) fail("invalid WAV length");
    rewind(file); exact(file,header,12);
    if(memcmp(header,"RIFF",4)||memcmp(header+8,"WAVE",4)||(uint64_t)u32(header+4)+8!=(uint64_t)length) fail("invalid RIFF boundary");
    while(ftell(file)<=length-8) {
        uint32_t size; uint64_t next;
        exact(file,header,8); size=u32(header+4); next=(uint64_t)ftell(file)+size+(size&1);
        if(next>(uint64_t)length) fail("chunk outside RIFF boundary");
        if(!memcmp(header,"fmt ",4)) {
            if(format||size<16) fail("invalid format chunk");
            exact(file,header,16);
            if(u16(header)!=1||u16(header+2)!=1||u32(header+4)!=16000||u32(header+8)!=32000||u16(header+12)!=2||u16(header+14)!=16) fail("expected 16kHz mono PCM16");
            format=1;
        } else if(!memcmp(header,"data",4)) {
            if(offset>=0) fail("multiple data chunks");
            offset=ftell(file); bytes=size;
        }
        if(fseek(file,(long)next,SEEK_SET)) fail("cannot seek WAV chunk");
    }
    if(ftell(file)!=length||!format||offset<0||bytes%2||bytes<14400||bytes>UINT32_MAX-36) fail("need complete PCM16 data including noise interval through sample 7200");
    count=bytes/2;
    x=calloc(count,sizeof(double)); z=calloc(count,sizeof(double)); norm=calloc(count,sizeof(double));
    if(!x||!z||!norm) fail("cannot allocate signal buffers");
    if(fseek(file,offset,SEEK_SET)) fail("cannot seek PCM data");
    for(index=0;index<count;index++) {
        int value; exact(file,header,2); value=(int)u16(header); if(value>=32768) value-=65536;
        x[index]=value/32768.0; if(fabs(x[index])>input_peak) input_peak=fabs(x[index]);
    }
    if(fclose(file)) fail("cannot close input");
    for(j=0;j<FFT_SIZE;j++) { window[j]=.5-.5*cos(2*acos(-1.0)*j/FFT_SIZE); window_sum+=window[j]; }
    for(frame=0;frame<24;frame++) {
        for(j=0;j<FFT_SIZE;j++) { spectrum[j].r=x[800+frame*HOP+j]*window[j]; spectrum[j].i=0; }
        fft(spectrum,0);
        for(j=0;j<BINS;j++) {
            double re=spectrum[j].r/window_sum,im=spectrum[j].i/window_sum;
            noise[j]+=(re*re+im*im)/24;
        }
    }
    frames=((size_t)count+HOP-1)/HOP+1;
    for(frame=0;frame<frames;frame++) {
        double gain[BINS];
        for(j=0;j<FFT_SIZE;j++) {
            int64_t pos=(int64_t)frame*HOP+j-HOP;
            spectrum[j].r=pos>=0&&pos<count?x[pos]*window[j]:0; spectrum[j].i=0;
        }
        fft(spectrum,0);
        for(j=0;j<BINS;j++) {
            double re=spectrum[j].r/window_sum,im=spectrum[j].i/window_sum;
            double power=re*re+im*im;
            double weighted_noise=WIENER_NOISE_WEIGHT*noise[j];
            double denominator=weighted_noise>1e-30?weighted_noise:1e-30;
            double posterior=power/denominator;
            double immediate=posterior>1?posterior-1:0;
            double prior=frame ? .98*previous_gain[j]*previous_gain[j]*previous_power[j]/denominator
                                 +.02*immediate : immediate;
            gain[j]=prior/(1+prior);
            if(gain[j]<.05) gain[j]=.05;
            if(!isfinite(gain[j])) fail("non-finite Wiener gain");
            previous_power[j]=power;
            previous_gain[j]=gain[j];
        }
        for(j=0;j<BINS;j++) {
            spectrum[j].r*=gain[j]; spectrum[j].i*=gain[j];
        }
        spectrum[0].i=0; spectrum[HOP].i=0;
        for(j=1;j<HOP;j++) { spectrum[FFT_SIZE-j].r=spectrum[j].r; spectrum[FFT_SIZE-j].i=-spectrum[j].i; }
        fft(spectrum,1);
        for(j=0;j<FFT_SIZE;j++) {
            int64_t pos=(int64_t)frame*HOP+j-HOP;
            if(pos>=0&&pos<count) { z[pos]+=spectrum[j].r*window[j]; norm[pos]+=window[j]*window[j]; }
        }
    }
    for(index=0;index<count;index++) {
        double q;
        if(norm[index]<=1e-10) fail("uncovered output sample");
        z[index]/=norm[index];
        if(!isfinite(z[index])) fail("non-finite output sample");
        if(fabs(z[index])>output_peak) output_peak=fabs(z[index]);
        q=z[index]*32768; q=q>=0?floor(q+.5):ceil(q-.5);
        if(q< -32768||q>32767) overflows++;
    }
    if(!measure) {
        if(overflows) fail("PCM16 overflow; no output saved and no clipping or gain applied");
        fd=_open(output,_O_WRONLY|_O_CREAT|_O_EXCL|_O_BINARY,_S_IREAD|_S_IWRITE);
        if(fd<0) fail("cannot exclusively create output WAV");
        file=_fdopen(fd,"wb"); if(!file) { _close(fd); fail("cannot open output stream"); }
        fwrite("RIFF",1,4,file); put32(file,bytes+36); fwrite("WAVEfmt ",1,8,file);
        put32(file,16); put16(file,1); put16(file,1); put32(file,16000); put32(file,32000); put16(file,2); put16(file,16);
        fwrite("data",1,4,file); put32(file,bytes);
        for(index=0;index<count;index++) {
            double q=z[index]*32768; q=q>=0?floor(q+.5):ceil(q-.5); put16(file,(uint16_t)(int)q);
        }
        if(ferror(file)) fail("cannot write output WAV");
        if(fclose(file)) fail("cannot close output WAV");
    }
    free(x); free(z); free(norm);
    printf("{\"tool_version\":\"cnr-wiener-fixed/1\",\"candidate\":\"%s\",\"noise_weight\":%.17g,\"prior_smoothing\":0.98,\"minimum_gain\":0.05,\"sample_rate_hz\":16000,\"noise_frames\":24,\"sample_count\":%lu,\"input_peak\":%.17g,\"output_peak\":%.17g,\"would_overflow_samples\":%lu}\n",WIENER_ID,WIENER_NOISE_WEIGHT,(unsigned long)count,input_peak,output_peak,(unsigned long)overflows);
    return 0;
}
