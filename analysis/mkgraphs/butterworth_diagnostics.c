/* Diagnose the actual Butterworth PCM16 mixture, with a matched filtered Clean.
 * Compile once per fixed filter: -DBPF_NUMBER=1 or -DBPF_NUMBER=2.
 * The frozen production SOS and gain are included directly from their C source.
 */
#ifndef BPF_NUMBER
#error Compile with BPF_NUMBER=1 or BPF_NUMBER=2
#endif
#define main frozen_butterworth_cli_main
#if BPF_NUMBER == 1
#include "../../code/pre/butterworth1/butterworth1.c"
#elif BPF_NUMBER == 2
#include "../../code/pre/butterworth2/butterworth2.c"
#else
#error Unsupported BPF_NUMBER
#endif
#undef main

#include <float.h>
#include <limits.h>

#define DIAG_FS 16000
#define DIAG_SPEC 2048
#define DIAG_TEMP 512
#define DIAG_HOP_SPEC 1024
#define DIAG_HOP_TEMP 256
#define DIAG_BINS_SPEC 1025
#define DIAG_BINS_TEMP 257
#define DIAG_PREFIX_START 800
#define DIAG_PREFIX_FRAMES 24

typedef struct { double re, im; } DiagComplex;
typedef struct { double *samples; size_t count; } DiagWave;
typedef struct { double power_bias_db, tvd, true_power; size_t frames; } DiagError;

static void diag_fail(const char *message) { fprintf(stderr,"Butterworth diagnostics failed: %s\n",message); exit(1); }
static unsigned diag_u16(const unsigned char *p) { return p[0] | ((unsigned)p[1]<<8); }
static uint32_t diag_u32(const unsigned char *p) { return diag_u16(p) | ((uint32_t)diag_u16(p+2)<<16); }
static void diag_exact(FILE *f,unsigned char *p,size_t n) { if(fread(p,1,n,f)!=n) diag_fail("truncated WAV"); }
static double *diag_alloc(size_t count) {
    double *p;
    if(!count || count>SIZE_MAX/sizeof(double) || !(p=calloc(count,sizeof(double)))) diag_fail("memory allocation failed");
    return p;
}
static DiagWave diag_wave(const char *path) {
    DiagWave result={0};
    unsigned char header[16]; uint32_t bytes=0; long length,offset=-1; int format=0;
    FILE *f=fopen(path,"rb"); if(!f) diag_fail("cannot open WAV");
    if(fseek(f,0,SEEK_END) || (length=ftell(f))<12) diag_fail("invalid WAV length");
    rewind(f);diag_exact(f,header,12);
    if(memcmp(header,"RIFF",4)||memcmp(header+8,"WAVE",4)||(uint64_t)diag_u32(header+4)+8!=(uint64_t)length) diag_fail("invalid RIFF");
    while(ftell(f)<=length-8) {
        uint32_t size;uint64_t next;
        diag_exact(f,header,8);size=diag_u32(header+4);next=(uint64_t)ftell(f)+size+(size&1);
        if(next>(uint64_t)length) diag_fail("chunk outside RIFF");
        if(!memcmp(header,"fmt ",4)) {
            if(format||size<16) diag_fail("invalid format chunk");
            diag_exact(f,header,16);
            if(diag_u16(header)!=1||diag_u16(header+2)!=1||diag_u32(header+4)!=DIAG_FS||
               diag_u32(header+8)!=DIAG_FS*2||diag_u16(header+12)!=2||diag_u16(header+14)!=16)
                diag_fail("expected 16kHz mono PCM16 WAV");
            format=1;
        } else if(!memcmp(header,"data",4)) {
            if(offset>=0) diag_fail("duplicate data chunk");
            offset=ftell(f);bytes=size;
        }
        if(fseek(f,(long)next,SEEK_SET)) diag_fail("cannot seek WAV chunk");
    }
    if(ftell(f)!=length||!format||offset<0||!bytes||bytes%2) diag_fail("invalid PCM payload");
    result.count=bytes/2;result.samples=diag_alloc(result.count);
    if(fseek(f,offset,SEEK_SET)) diag_fail("cannot seek PCM payload");
    for(size_t i=0;i<result.count;i++) {
        int value;diag_exact(f,header,2);value=(int)diag_u16(header);
        if(value>=32768) value-=65536;
        result.samples[i]=value/32768.0;
    }
    if(fclose(f)) diag_fail("cannot close WAV");
    return result;
}
static void diag_fft(DiagComplex *x,int n) {
    int j=0;
    for(int i=1;i<n;i++) {
        int bit=n>>1;
        for(;j&bit;bit>>=1) j^=bit;
        j^=bit;
        if(i<j) {DiagComplex t=x[i];x[i]=x[j];x[j]=t;}
    }
    for(int size=2;size<=n;size*=2) {
        double angle=-2*acos(-1.0)/size,br=cos(angle),bi=sin(angle),wr=1,wi=0;
        for(int k=0;k<size/2;k++) {
            for(int i=k;i<n;i+=size) {
                int b=i+size/2;
                double tr=wr*x[b].re-wi*x[b].im,ti=wr*x[b].im+wi*x[b].re;
                x[b].re=x[i].re-tr;x[b].im=x[i].im-ti;
                x[i].re+=tr;x[i].im+=ti;
            }
            double next=wr*br-wi*bi;wi=wr*bi+wi*br;wr=next;
        }
    }
}
static void diag_window(double *w,int n,double *sum,double *square) {
    *sum=0;*square=0;
    for(int i=0;i<n;i++) {
        w[i]=.5-.5*cos(2*acos(-1.0)*i/n);
        *sum+=w[i];*square+=w[i]*w[i];
    }
}
static void diag_psd(const double *signal,size_t begin,int n,const double *w,int detrend,
                     double scale,double *out) {
    DiagComplex x[DIAG_SPEC];double mean=0;
    if(detrend) {
        for(int i=0;i<n;i++) mean+=signal[begin+i];
        mean/=n;
    }
    for(int i=0;i<n;i++) {x[i].re=(signal[begin+i]-mean)*w[i];x[i].im=0;}
    diag_fft(x,n);
    for(int i=0;i<=n/2;i++) {
        double factor=(i==0||i==n/2)?1:2;
        out[i]=factor*(x[i].re*x[i].re+x[i].im*x[i].im)*scale;
    }
}
static double diag_sum(const double *v,int n) {
    double sum=0;for(int i=0;i<n;i++) sum+=v[i];return sum;
}
static size_t diag_size(const char *s) {
    char *tail=NULL;unsigned long value;
    if(!s[0]||strspn(s,"0123456789")!=strlen(s)) diag_fail("invalid sample index");
    errno=0;value=strtoul(s,&tail,10);
    if(errno==ERANGE||!tail||*tail) diag_fail("sample index out of range");
    return (size_t)value;
}
static DiagError diag_error(const double *estimate,const double *target,size_t frames) {
    DiagError e={NAN,NAN,diag_sum(target,DIAG_BINS_TEMP),frames};
    double a=diag_sum(estimate,DIAG_BINS_TEMP);
    if(a>0 && e.true_power>0) {
        e.power_bias_db=10*log10(a/e.true_power);e.tvd=0;
        for(int i=0;i<DIAG_BINS_TEMP;i++)
            e.tvd+=fabs(estimate[i]/a-target[i]/e.true_power)/2;
    }
    return e;
}
static void diag_number(double x) {if(isfinite(x)) printf("%.17g",x);else fputs("null",stdout);}
static void diag_error_json(DiagError e) {
    printf("{\"frames\":%lu,\"true_noise_power\":",(unsigned long)e.frames);
    diag_number(e.true_power);fputs(",\"power_bias_db\":",stdout);diag_number(e.power_bias_db);
    fputs(",\"shape_tvd\":",stdout);diag_number(e.tvd);fputc('}',stdout);
}
static int diag_compare(const void *a,const void *b) {
    double x=*(const double*)a,y=*(const double*)b;return x<y?-1:x>y;
}
static double diag_median(double *values,size_t n) {
    if(!n) return NAN;
    qsort(values,n,sizeof(double),diag_compare);
    return n%2?values[n/2]:(values[n/2-1]+values[n/2])/2;
}

int main(int argc,char **argv) {
    const char *mixture_path=NULL,*reference_path=NULL;
    size_t start=0,end=0,split=0;double common_gain=0;
    DiagWave mixture,reference;
    double *speech,*added,*medians,*frame_snr;
    double temporal_window[DIAG_TEMP],spectral_window[DIAG_SPEC];
    double temporal_sum,temporal_square,spectral_sum,spectral_square;
    double estimate[DIAG_BINS_TEMP]={0},true_noise[DIAG_BINS_TEMP]={0};
    double before[DIAG_BINS_TEMP]={0},after[DIAG_BINS_TEMP]={0};
    double prefix_speech=0,prefix_noise=0,clean_rms=0,normalization;
    double speech_spectrum[DIAG_BINS_SPEC]={0},noise_spectrum[DIAG_BINS_SPEC]={0};
    size_t true_frames=0,before_frames=0,after_frames=0,spectral_frames=0,short_frames=0,valid=0,zero_clean=0,zero_noise=0;
    if(argc<11 || !(argc&1)) diag_fail("expected --mixture --reference --gain --start --end [--split]");
    for(int i=1;i<argc;i+=2) {
        char *tail=NULL;
        if(!strcmp(argv[i],"--mixture")&&!mixture_path) mixture_path=argv[i+1];
        else if(!strcmp(argv[i],"--reference")&&!reference_path) reference_path=argv[i+1];
        else if(!strcmp(argv[i],"--gain")&&common_gain==0) {
            common_gain=strtod(argv[i+1],&tail);
            if(!tail||*tail||!isfinite(common_gain)||common_gain<=0) diag_fail("invalid paired Clean gain");
        } else if(!strcmp(argv[i],"--start")&&!start) {
            start=diag_size(argv[i+1]);
        } else if(!strcmp(argv[i],"--end")&&!end) {
            end=diag_size(argv[i+1]);
        } else if(!strcmp(argv[i],"--split")&&!split) {
            split=diag_size(argv[i+1]);
        } else diag_fail("unknown or duplicate argument");
    }
    if(!mixture_path||!reference_path||!start||!end||!common_gain||start>=end||start<7200)
        diag_fail("incomplete inputs or invalid registered interval");
    mixture=diag_wave(mixture_path);reference=diag_wave(reference_path);
    if(mixture.count!=reference.count||end>mixture.count||mixture.count<7200||
       (split&&(split<=start||split>=end))) diag_fail("reference length or Changing split mismatch");
    speech=diag_alloc(mixture.count);added=diag_alloc(mixture.count);
    Section sections[SECTION_COUNT];memset(sections,0,sizeof(sections));
    for(int i=0;i<SECTION_COUNT;i++) {
        for(int j=0;j<3;j++) sections[i].b[j]=SOS[i][j];
        for(int j=0;j<2;j++) sections[i].a[j]=SOS[i][j+4];
    }
    for(size_t i=0;i<mixture.count;i++) {
        double x=reference.samples[i]*common_gain,y;
        for(int j=0;j<SECTION_COUNT;j++) {
            Section *s=&sections[j];
            y=s->b[0]*x+s->z[0];
            s->z[0]=s->b[1]*x-s->a[0]*y+s->z[1];
            s->z[1]=s->b[2]*x-s->a[1]*y;
            x=y;
        }
        speech[i]=x*OUTPUT_GAIN;
        added[i]=mixture.samples[i]-speech[i];
        if(!isfinite(speech[i])||!isfinite(added[i])) diag_fail("non-finite filtered component");
    }
    diag_window(temporal_window,DIAG_TEMP,&temporal_sum,&temporal_square);
    diag_window(spectral_window,DIAG_SPEC,&spectral_sum,&spectral_square);
    for(int t=0;t<DIAG_PREFIX_FRAMES;t++) {
        size_t begin=DIAG_PREFIX_START+(size_t)t*DIAG_HOP_TEMP;
        double p[DIAG_BINS_TEMP],s[DIAG_BINS_TEMP],n[DIAG_BINS_TEMP];
        double scale=1/(temporal_sum*temporal_sum);
        diag_psd(mixture.samples,begin,DIAG_TEMP,temporal_window,0,scale,p);
        diag_psd(speech,begin,DIAG_TEMP,temporal_window,0,scale,s);
        diag_psd(added,begin,DIAG_TEMP,temporal_window,0,scale,n);
        for(int b=0;b<DIAG_BINS_TEMP;b++) {estimate[b]+=p[b]/DIAG_PREFIX_FRAMES;prefix_speech+=s[b];prefix_noise+=n[b];}
    }
    for(size_t begin=0;begin+DIAG_TEMP<=mixture.count;begin+=DIAG_HOP_TEMP) {
        if(begin>=start&&begin+DIAG_TEMP<=end) {
            double p[DIAG_BINS_TEMP],se=0,ne=0;
            diag_psd(added,begin,DIAG_TEMP,temporal_window,0,1/(temporal_sum*temporal_sum),p);
            for(int b=0;b<DIAG_BINS_TEMP;b++) true_noise[b]+=p[b];
            true_frames++;
            for(size_t i=begin;i<begin+DIAG_TEMP;i++) {se+=speech[i]*speech[i];ne+=added[i]*added[i];}
            if(se==0) zero_clean++;
            if(ne==0) zero_noise++;
            short_frames++;
        }
        if(split&&begin>=start&&begin+DIAG_TEMP<=end) {
            double p[DIAG_BINS_TEMP];
            if(begin+DIAG_TEMP<=split) {
                diag_psd(added,begin,DIAG_TEMP,temporal_window,0,1/(temporal_sum*temporal_sum),p);
                for(int b=0;b<DIAG_BINS_TEMP;b++) before[b]+=p[b];before_frames++;
            } else if(begin>=split) {
                diag_psd(added,begin,DIAG_TEMP,temporal_window,0,1/(temporal_sum*temporal_sum),p);
                for(int b=0;b<DIAG_BINS_TEMP;b++) after[b]+=p[b];after_frames++;
            }
        }
    }
    if(!true_frames||!short_frames||(split&&(!before_frames||!after_frames))) diag_fail("no complete diagnostic frames");
    for(int b=0;b<DIAG_BINS_TEMP;b++) {
        true_noise[b]/=true_frames;
        if(before_frames) before[b]/=before_frames;
        if(after_frames) after[b]/=after_frames;
    }
    for(size_t i=start;i<end;i++) clean_rms+=speech[i]*speech[i];
    clean_rms=sqrt(clean_rms/(end-start));if(!(clean_rms>0)) diag_fail("silent paired Clean");
    normalization=1/clean_rms;
    medians=diag_alloc(short_frames);frame_snr=diag_alloc(short_frames);
    for(size_t begin=0;begin+DIAG_TEMP<=mixture.count;begin+=DIAG_HOP_TEMP) {
        if(begin>=start&&begin+DIAG_TEMP<=end) {
            double se=0,ne=0;
            for(size_t i=begin;i<begin+DIAG_TEMP;i++) {se+=speech[i]*speech[i];ne+=added[i]*added[i];}
            frame_snr[valid]=se>0&&ne>0?10*log10(se/ne):NAN;
            if(isfinite(frame_snr[valid])) medians[valid]=frame_snr[valid];
            valid++;
        }
    }
    size_t valid_median=0;
    for(size_t i=0;i<valid;i++) if(isfinite(frame_snr[i])) medians[valid_median++]=frame_snr[i];
    double median=diag_median(medians,valid_median);
    for(size_t begin=0;begin+DIAG_SPEC<=mixture.count;begin+=DIAG_HOP_SPEC) {
        if(begin>=start&&begin+DIAG_SPEC<=end) {
            double s[DIAG_BINS_SPEC],n[DIAG_BINS_SPEC];
            double scale=1/(DIAG_FS*spectral_square);
            diag_psd(speech,begin,DIAG_SPEC,spectral_window,1,scale,s);
            diag_psd(added,begin,DIAG_SPEC,spectral_window,1,scale,n);
            for(int b=0;b<DIAG_BINS_SPEC;b++) {speech_spectrum[b]+=s[b];noise_spectrum[b]+=n[b];}
            spectral_frames++;
        }
    }
    if(!spectral_frames) diag_fail("no complete spectral frames");
    for(int b=0;b<DIAG_BINS_SPEC;b++) {
        double scale=normalization*normalization/spectral_frames;
        speech_spectrum[b]*=scale;noise_spectrum[b]*=scale;
    }
    printf("{\"version\":1,\"filter\":\"%s\",\"sample_count\":%lu,\"start_sample\":%lu,\"end_sample\":%lu,",
        FILTER_ID,(unsigned long)mixture.count,(unsigned long)start,(unsigned long)end);
    fputs("\"paired_clean_gain\":",stdout);diag_number(common_gain);
    fputs(",\"filtered_clean_rms\":",stdout);diag_number(clean_rms);
    fputs(",\"e1\":{\"estimate_frames\":24,\"estimate_start_sample\":800,\"estimate_end_sample\":7200,",stdout);
    fputs("\"estimate_power\":",stdout);diag_number(diag_sum(estimate,DIAG_BINS_TEMP));
    fputs(",\"speech_component_percent\":",stdout);
    diag_number(prefix_speech+prefix_noise>0?100*prefix_speech/(prefix_speech+prefix_noise):NAN);
    fputs(",\"overall\":",stdout);diag_error_json(diag_error(estimate,true_noise,true_frames));
    if(split) {
        fputs(",\"before\":",stdout);diag_error_json(diag_error(estimate,before,before_frames));
        fputs(",\"after\":",stdout);diag_error_json(diag_error(estimate,after,after_frames));
    }
    fputs("},\"m2\":{\"frame_count\":",stdout);printf("%lu",(unsigned long)spectral_frames);
    fputs(",\"speech_psd\":[",stdout);
    for(int b=0;b<DIAG_BINS_SPEC;b++) {if(b) fputc(',',stdout);diag_number(speech_spectrum[b]);}
    fputs("],\"added_noise_psd\":[",stdout);
    for(int b=0;b<DIAG_BINS_SPEC;b++) {if(b) fputc(',',stdout);diag_number(noise_spectrum[b]);}
    fputs("]},\"m3\":{\"frame_count\":",stdout);printf("%lu",(unsigned long)short_frames);
    fputs(",\"valid_frames\":",stdout);printf("%lu",(unsigned long)valid_median);
    fputs(",\"zero_clean_frames\":",stdout);printf("%lu",(unsigned long)zero_clean);
    fputs(",\"zero_noise_frames\":",stdout);printf("%lu",(unsigned long)zero_noise);
    fputs(",\"median_db\":",stdout);diag_number(median);
    fputs(",\"frame_snr_db\":[",stdout);
    for(size_t i=0;i<valid;i++) {if(i) fputc(',',stdout);diag_number(frame_snr[i]);}
    fputs("]}}\n",stdout);
    free(mixture.samples);free(reference.samples);free(speech);free(added);free(medians);free(frame_snr);
    return 0;
}
