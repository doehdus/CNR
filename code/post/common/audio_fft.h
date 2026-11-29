/* Shared PCM16 byte helpers and 512-point FFT for postprocessing.
 * The including algorithm defines FFT_SIZE and fail(message).
 */
#ifndef CNR_POST_AUDIO_FFT_H
#define CNR_POST_AUDIO_FFT_H
#ifndef FFT_SIZE
#error Define FFT_SIZE before including audio_fft.h
#endif
typedef struct { double r, i; } Complex;
static unsigned u16(const unsigned char *p) { return p[0] | ((unsigned)p[1]<<8); }
static uint32_t u32(const unsigned char *p) { return u16(p) | ((uint32_t)u16(p+2)<<16); }
static void exact(FILE *f,unsigned char *p,size_t n) { if(fread(p,1,n,f)!=n) fail("truncated WAV"); }
static void put16(FILE *f,unsigned v) { fputc(v&255,f); fputc((v>>8)&255,f); }
static void put32(FILE *f,uint32_t v) { put16(f,v&65535); put16(f,v>>16); }

/* Double precision radix-2 FFT; inverse is normalized by FFT_SIZE. */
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
#endif
