# ConstructionNoiseReduction

공사 소음 환경의 깨끗한 음성·소음·합성음을 분석해 Butterworth 전처리와 고정형 SS·Wiener·Log-MMSE의 파라미터 후보를 정합니다. WAV 오프라인 처리 결과의 STOI·ESTOI와 청취평가를 비교해 작업 지시·위험 경고의 전달 효과를 분석한 보고서를 작성합니다.

## macOS에서 로컬 실행

Node.js 22.23.4가 준비된 환경에서 실행합니다. Node.js 설치는 필요한 팀원이 직접 진행합니다.

```bash
cd website
npm ci
npm run dev
```

`npm ci`는 처음 실행하거나 의존성 잠금 파일이 변경됐을 때 사용합니다. 이후에는 `git pull` 후 `npm run dev`로 실행합니다.

개발 서버가 현재 입력 음원과 로컬 DB를 준비합니다. 브라우저에서 `http://localhost:5173/website/`에 접속합니다. 배포 계정 설정은 필요하지 않습니다. 새 분석·처리 결과는 완료 후 연결합니다.

## 진행 방향

1. **자료 준비** — 등록된 깨끗한 음성·소음·합성음과 대응 기준음을 확인합니다.
2. **세 자료 재분석** — Clean·Noise·Mixture를 보고서의 질문에 맞춰 분석합니다. 기존 Noise·Mixture 분석도 체계화해 새 회차로 다시 수행하고 후보 선정 근거를 모읍니다. C로 수치를 저장하고 Python은 완료 수치의 그래프를, 웹은 결과 조회를 담당합니다.
3. **후보 선정과 처리** — 분석을 근거로 Butterworth와 고정형 SS·Wiener·Log-MMSE의 후보를 정합니다. Butterworth는 세 알고리즘 앞의 전처리로 적용합니다.
4. **객관 평가와 청취평가** — 최종 처리 음원의 STOI·ESTOI를 계산한 뒤 정해진 기준으로 청취평가 음원을 선정합니다.
5. **비교 보고서** — 같은 문장·화자·소음·SNR의 객관 지표와 청취평가 결과를 대응시켜 분석 보고서를 작성합니다.

합성 계획 12개 원음 × 소음 3종 × SNR 4단계의 144개를 실제 등록했습니다. 전체 합성 조건에 공통 후보의 모든 조합을 적용합니다. 확정한 처리 조합과 생성 계획 수량은 아래 최종 목적 기록을 따르며 청취평가 참여 인원은 추후 정합니다.

확정한 13단계·공통 후보 수·전체 처리 계획과 재분석 설계는 [최종 목적과 실험 진행 순서](PROJECT_CONTEXT.md#2026-11-23-최종-목적과-실험-진행-순서)를 따릅니다. 세부 파라미터·분석 조건·청취평가 선정 기준은 해당 단계에서 필요한 항목부터 하나씩 정합니다.

GitHub에는 현재 입력 WAV 171개와 코드·설정·검사 자료를 공유합니다. 이전 분석·처리·평가는 로컬 `before1123/`에 보관합니다. [폴더 구조와 실행 방법](CONTRIBUTING.md)을 따릅니다.

## 작업 위치

| 위치 | 역할 |
| --- | --- |
| `analysis/graphs/` | 이번 Butterworth 선정 그래프 |
| `analysis/mkgraphs/` | 분석·후보 비교·그래프 생성 코드 |
| `analysis/results/` | 이번 선정의 분석 기록과 근거 |
| `data/` | 원음·소음·평가 기준음·합성음과 재현 자료 |
| `code/` | 처리·평가·입력 준비 코드, 설정, 테스트 |
| `experiment/` | 새 전처리·후처리·평가·청취평가·보고서 결과 |
| `before1123/` | 이전 결과·코드·설정 보관 |
| `export/` | 완료 자료 검증·웹 전달 |
| `website/` | 자료 조회·비교·청음평가 |

## 현재 진행

홈페이지를 최종 결과 중심의 4개 메뉴로 개편하고 [배포했습니다](https://cnr.hillyparsnip1.chatgpt.site/website/). 제공받은 Log01·FastEnhancer01 결과를 포함해 6가지 방식의 실제 CSV를 비교하며 신규 8개 음원 청취평가와 기존 회차 기록을 분리합니다. 확정 설정·음원 수량·검증·배포 기록은 [최종 결과 홈페이지와 8개 청취평가](PROJECT_CONTEXT.md#2026-12-03-최종-결과-홈페이지와-8개-청취평가)를 따릅니다.

추가 비교인 Butterworth 01 → 저자 기본값 `OM_LSA_IMCRA01`·프로젝트 후보 `OM_LSA_IMCRA02`의 처리와 STOI·ESTOI 대응 비교를 완료했습니다. [설정 근거·완료 수량·조건별 결과](PROJECT_CONTEXT.md#2026-12-03-om_lsa_imcra0102-설정과-대응-비교)를 확인합니다.

이번 선정의 분석 기록·기본 그래프 24장·후보 비교 그래프 3장은 유지합니다. 입력 원음·소음·기준음·합성음 171개도 그대로 보존했습니다.

확정한 두 Butterworth 필터의 SOS 계수를 각각 C 코드에 넣고, 공통 출력 감쇠 −1.7dB로 중간 WAV를 **각 144개, 총 288개** 생성·검증했습니다. 독립 SciPy 처리와 최대 차이는 **0 LSB**, 클리핑은 0샘플입니다. 회차별 결과는 WAV 144개·통합 기록 1개·코드 사본 2개의 **147파일**로 보존합니다.

팀원 고정형 SS 구현을 확인해 같은 동작을 C로 옮겼습니다. 감산 1(`ss01`)·감산 5(`ss02`)의 C 코드와 결과 회차를 각각 분리했습니다. Wiener 01(`μ=1.0`)·02(`μ=1.5`)도 C로 구현했습니다. 두 Butterworth 출력에서 SS·Wiener 네 후보로 분기한 **1,152개 WAV**를 생성·검증하고, 동일 조건으로 STOI·ESTOI **2,304값**을 계산해 저장했습니다. 기존 그룹별 10개 평가의 [확정 배정과 구현 기록](PROJECT_CONTEXT.md#2026-11-29-그룹별-10개-고정-배정순서-확정)은 보존하며 현재 홈페이지의 ‘기존 청취평가 기록’에서 이용합니다.

[SS·Wiener STOI·ESTOI 재측정 결과](experiment/evaluation/post_candidates/20261126T125101Z-a13a2f59/result.json), [평가 기록](PROJECT_CONTEXT.md#2026-11-26-sswiener-stoiestoi-재측정), [Wiener 후보별 완료 기록](PROJECT_CONTEXT.md#2026-11-26-butterworth-후-wiener-후보별-처리), [SS 후보별 완료 기록](PROJECT_CONTEXT.md#2026-11-26-고정형-ss-후보별-코드와-결과-분리), [Butterworth 완료 기록](PROJECT_CONTEXT.md#2026-11-24-butterworth-고정-sos와-간소화-결과), [폴더 구조와 실행법](CONTRIBUTING.md)을 따릅니다.

## 문서

- [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md)에 확정한 문장·파일명·평가 기준을 기록합니다.
- [CONTRIBUTING.md](CONTRIBUTING.md)에서 설치 도구·실행 명령·현재 구현 상태를 확인합니다.
- [AGENTS.md](AGENTS.md)는 코드 작업 시 지킬 기준입니다.
