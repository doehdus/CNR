# 개발·실행 안내

연구 범위·수량·대역·보관 범위는 [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md#2026-11-24-폴더-재정리와-butterworth-새-시작)를 따른다.

## 폴더 구조

```text
analysis/
  graphs/<주제>/<회차>/           이번 선정 그래프와 최신 위치 목록
  mkgraphs/                      C 수치 계산·Python 실행·그래프 생성
  results/signals/<회차>/         분석 수치·CSV·manifest
  results/candidates/butterworth/ 후보 비교와 선정 근거
data/
  clean/                         원음 12개
  noise/                         원본 소음 3개
  reference/                     합성 대응 기준음 12개
  mixtures/<소음>/snr<SNR>/       합성음 144개
  metadata/                      문장·화자·입력 목록·지문·이동 기록
  preparation/                   합성 구간·배율·검증표·확장 소음
code/
  pre/butterworth1/               SOS 4절을 내장한 butterworth1.c
  pre/butterworth2/               SOS 16절을 내장한 butterworth2.c
  pre/run_research_bpf.py         두 후보 공통 컴파일·실행·검증·기록
  post/ss_fixed/ss01/            감산 1을 고정한 ss01.c
  post/ss_fixed/ss02/            감산 5를 고정한 ss02.c
  post/ss_fixed/common/           두 후보의 공통 C 처리 코드
  post/ss_fixed/reference/        팀원 처리 코드·원래 결과 지문 참조
  post/common/inputs.py           SS·Wiener 공통 Butterworth 입력 검증
  post/common/audio_fft.h         SS·Wiener 공통 PCM16·FFT 함수
  post/run_research_ss.py         두 전처리 × SS 두 후보 실행·검증·기록
  post/wiener_fixed/wiener01/     소음 가중치 1.0을 고정한 wiener01.c
  post/wiener_fixed/wiener02/     소음 가중치 1.5를 고정한 wiener02.c
  post/wiener_fixed/common/       두 Wiener 후보의 공통 C 처리 코드
  post/run_research_wiener.py     두 전처리 × Wiener 두 후보 실행·검증·기록
  prepare/                       합성 재현·입력 점검
  evaluation/                    STOI·ESTOI·Wiener 배치·청취 선정 코드
  config/workflow.json           공통 후보·분석 설정·출력 위치
  tests/                         연구 코드 검증
  requirements.in / .txt          Python 의존성
experiment/
  history/ss_fixed/<전처리>/       이전 통합 SS 회차 원문 보관
  pre/butterworth1result/<회차>/  새 후보 1 결과
  pre/butterworth2result/<회차>/  새 후보 2 결과
  post/ss_fixed/<후보>/<전처리>/<회차>/  SS 후보별 처리 결과
  post/wiener_fixed/<후보>/<전처리>/<회차>/  Wiener 후보별 처리 결과
  evaluation/                    완료 지표
  listening/                     청취 선정·배정·문항·척도 버전
  report/                        비교표·그림·보고서
before1123/                      이전 결과 보관
export/                          웹 전달 코드·paths.json·전달 테스트
website/                         화면·서버·공용 로직·웹 테스트
scripts/                         Git 업로드 검사
.tools/ · .venv/ · .cache/        프로젝트 도구·의존성·캐시
```

고정형 SS 감산 1·5는 각각 `ss01.c`·`ss02.c`에서 감산 강도를 고정한다. 공통 FFT·소음 추정·복원 코드는 `common/ss_fixed_engine.h`를 사용하며 실행 시 감산 강도를 덮어쓰지 않는다. Wiener 01·02도 각각 `wiener01.c`·`wiener02.c`와 `wiener_fixed/common/wiener_engine.h`에서 고정 설정으로 처리한다. Log-MMSE는 아직 미구현이다. SS·Wiener의 처리식·설정·완료 수량은 [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md)를 따른다.

Butterworth SOS 계수는 각 C 파일에 고정하며 실행 시 계수 덮어쓰기를 받지 않는다. 사용자가 확정한 공통 출력 감쇠 −1.7dB도 각 C 파일에 고정한다. 입력·출력 경로와 측정 전용 옵션만 받으며 파일별 음량 보정은 하지 않는다. −3dB 차단 주파수는 통과대역 기준이고, 공통 출력 감쇠를 포함한 절대 차단점 이득은 약 −4.7103dB다. Python은 컴파일·실행·독립 검증·기록을 담당하고 실행파일은 `.cache/noise_analysis/`에 둔다.

새 Butterworth 회차는 소음/SNR별 WAV 144개, 설정·환경·조건별 수치·입출력 지문·검증을 합친 `result.json` 1개, `code/`의 실제 C·공통 Python 사본 2개로 총 147파일을 저장한다. 별도 SOS·환경·조건·검증·manifest JSON과 latest 포인터를 만들지 않는다. 결과를 사용할 때 회차 경로를 명시한다. 소스 사본 실행 시 프로젝트 루트를 찾아 해당 C 사본을 사용한다.

처리 전에 전 144조건의 헤드룸을 측정한다. PCM16 범위 초과 시 출력 WAV를 만들지 않고 중단한다. 자동 클리핑·감쇠·정규화는 하지 않으며 설정 변경이 필요하면 사용자에게 확인한다. 통과한 결과만 독립 SciPy SOS·동일 PCM16 반올림과 샘플 단위 비교한 뒤 완료 저장한다.

기존 완료 기록 원문은 보존한다. 분석의 명시적 경로 매핑으로 새 저장 위치를 해석하며 보관 자료를 활성 결과로 자동 연결하지 않는다. 기존 분석의 manifest·latest 규격은 유지한다. 원음·완료 결과·응답 원점수·기존 변경 사항을 보존한다.

## 도구와 검증

Windows 프로젝트 루트에서 실행한다. C는 `.tools/tcc/tcc.exe`, Python은 `.venv/Scripts/python.exe`를 사용한다. `C:\Fied`의 도구·패키지·설정은 사용하지 않는다.

```powershell
& .\.venv\Scripts\python.exe code/prepare/inspect_mixtures.py
& .\.venv\Scripts\python.exe -m unittest discover -s code/tests -t code -v
& .\.venv\Scripts\python.exe -m unittest discover -s export/tests -v
```

새 분석·처리는 아래 명령이다. 폴더 정리에서는 전체 배치를 실행하지 않는다.

```powershell
& .\.venv\Scripts\python.exe -m analysis.mkgraphs.run_research
& .\.venv\Scripts\python.exe -m analysis.mkgraphs.research_bpf --config <후보비교설정.json>
& .\.venv\Scripts\python.exe code/pre/run_research_bpf.py --candidate bpf01
& .\.venv\Scripts\python.exe code/pre/run_research_bpf.py --candidate bpf02
```

그림 배치만 복구하려면 프로젝트 Python으로 `-m analysis.mkgraphs.graph_output`을 실행한다. 수치는 재계산하지 않으며 변경된 그림은 덮어쓰지 않는다.

고정형 SS 재현은 입력 Butterworth 완료 회차 두 개를 명시한다. 아래는 이번에 검증한 입력이며, 보관본이나 latest 포인터를 자동 선택하지 않는다.

```powershell
& .\.venv\Scripts\python.exe code/post/run_research_ss.py --bpf1 experiment/pre/butterworth1result/20261124T143914Z-5b54dbe9 --bpf2 experiment/pre/butterworth2result/20261124T143946Z-c6588e16
```

Wiener 01·02도 같은 Butterworth 완료 회차를 명시해 실행한다. 소음 가중치·사전 SNR 평활화·최소 이득은 각 C 후보에 고정되어 실행 중 변경되지 않는다.

```powershell
& .\.venv\Scripts\python.exe code/post/run_research_wiener.py --bpf1 experiment/pre/butterworth1result/20261124T143914Z-5b54dbe9 --bpf2 experiment/pre/butterworth2result/20261124T143946Z-c6588e16
```

Wiener 실행기도 전체 576조건의 헤드룸을 먼저 검사하고, C 출력 WAV를 독립 SciPy STFT·역 STFT 및 PCM16 반올림 결과와 샘플별 비교한다. SS·Wiener 실행기는 `code/post/common/inputs.py`에서 같은 Butterworth 입력 검증, `code/post/common/audio_fft.h`에서 PCM16·FFT 함수를 공유한다. Wiener 실행기는 SS 처리 코드를 가져오지 않는다. 각 후보·전처리 조합은 WAV 144개와 `result.json`·실행 당시 코드 사본을 별도 회차에 보존한다. 완료 회차는 [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md#2026-11-26-butterworth-후-wiener-후보별-처리)에 기록한다.

실행기는 입력 171개와 Butterworth 288개·완료 기록·발화 전 소음 추정 구간을 검증하고, 전체 576조건의 헤드룸을 먼저 측정한다. C가 WAV를 생성하고 Python은 독립 SciPy 결과 및 팀원 완료 WAV 지문과 대조한다. PCM16 범위 초과는 파일 생성 전에 중단하며 자동 클리핑·음량 보정을 하지 않는다. 검증 실패 시 완료 회차로 전달하지 않는다.

결과는 `experiment/post/ss_fixed/<ss01|ss02>/<bpf01|bpf02>/<회차>/`의 네 조합에 각각 WAV 144개, 통합 `result.json`, 후보별 C·공통 C·실행기·검증기·팀원 코드·팀원 CSV 사본 6개로 저장한다. CSV는 원래 WAV 지문 대조용 참조 자료이며 새 지표 계산 결과가 아니다. 2026-11-25의 전처리별 통합 회차는 `experiment/history/ss_fixed/<bpf01|bpf02>/`에 원문 보존하며 활성 배치가 자동 선택하지 않는다. 새 회차를 덮어쓰지 않고 별도 latest 포인터·JSON 묶음·음원 압축본을 만들지 않는다. 보존 실행기도 프로젝트 안에서 자신의 후보별 C·공통 코드·검증기·참조 사본을 사용한다.

객관 계산 도구는 `.venv/Scripts/python.exe code/evaluation/calculate_metrics.py`다. 기존 3문장 평가 카탈로그 호환 기능을 보존했다. 새 12문장 전체의 Butterworth 두 후보 × SS·Wiener 네 후보를 함께 평가할 때는 두 처리 회차 ID를 명시한다.

```powershell
& .\.venv\Scripts\python.exe code/evaluation/calculate_metrics.py --post-candidates --ss-run-id 20261126T085030Z-3eb9b0b1 --wiener-run-id 20261126T101826Z-36bd5774
```

결과는 `experiment/evaluation/post_candidates/<평가 회차>/`의 조건별 `conditions.csv`, 12문장 그룹 평균 `group_summary.csv`, 수량·입력 지문·방법을 기록한 `result.json`과 계산 코드 사본으로 저장한다. 같은 Butterworth·소음·SNR·문장에 속한 네 후보는 동일한 Clean 구간과 지연을 사용한다. 현재 완료 회차와 자료 관계는 [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md#2026-11-26-sswiener-stoiestoi-재측정)에 기록한다. 이전 Wiener 전용 계산은 `--wiener-fixed --wiener-run-id <회차>`로 재현할 수 있고 원래 계산 코드는 해당 평가 회차에 보존했다. Log-MMSE 지표 연결은 별도 작업이며 질문표·척도·응답 원점수 버전은 유지한다.

## 전달·웹·공유

OM-LSA+IMCRA의 저자 MATLAB 처리·평가 실행법은 [아래 전용 실행 안내](#om-lsa--imcra-저자-matlab-비교)를 따른다.

새 청취평가의 확정 배정·순서는 [그룹별 10개 고정 배정 기록](PROJECT_CONTEXT.md#2026-11-29-그룹별-10개-고정-배정순서-확정)을 따른다. 배정 원본은 `code/config/listening_study.json`이다. `.venv/Scripts/python.exe code/evaluation/select_listening_study.py`는 표의 WAV 존재·크기·SHA-256·형식을 검사한다. `--write`를 추가하면 해당 회차의 고정 `assignment.json`·`listening_test_manifest.csv`를 저장하며 기존 스냅샷과 다르면 중단한다. 음원·기존 계산 결과를 변경하거나 객관 점수를 연결하지 않는다. 배정 검증은 `.venv/Scripts/python.exe -m unittest discover -s code/tests/evaluation -p test_listening_study.py -v`로 실행한다.

`export_results.py`는 활성 설정의 회차를 서버 전용 스냅샷으로 전달하며 빌드는 이를 소비한다. 참가자는 `/website/listening-study.html?group=1`부터 `group=5`까지의 주소에서 이름·ID 입력이나 로그인 없이 시작한다. 서버는 그룹 표의 순서를 그대로 저장하고 같은 브라우저의 회차별 토큰으로 이어간다. 홈페이지 `/website/#listening-test`에서 그룹 번호·URL·QR과 현황·결과를 확인한다. 그룹 번호를 누르면 해당 청취평가 페이지로 이동한다. 같은 섹터의 ‘연구자 관리’에서 로그인한 뒤 최초 ‘이 계정으로 평가 관리 시작’을 누르며 계정과 브라우저 관리 키를 유지한다. 고정 배정표·QR·현황·원응답·수동 검토·분석 필터·CSV/JSON 백업을 확인할 수 있다. 기존 `/website/listening-study-admin.html`은 링크 호환용으로 남긴다. 후속 회차의 처리 방식·그룹·문항 수 확장은 [통합 섹터와 후속 회차 규격](PROJECT_CONTEXT.md#2026-11-29-청취평가-섹터-통합과-후속-회차-확장)을 따른다. 이전 회차는 관리 화면의 ‘이전 12개 평가 기록’ 링크 또는 `study=five-methods-20261128-v2` 쿼리로 접근하고 기존 관리 키·참가자 순서·원응답을 재사용한다. 이전 평가 도중이던 참가자를 새 회차로 자동 이관하지 않는다.

문항 표시 시점·배치와 다음 음원으로 넘어갈 때의 화면 이동은 [청취 응답 표시와 스크롤 수정](PROJECT_CONTEXT.md#2026-11-29-청취-응답-표시와-다음-음원-스크롤-수정)을 따른다. 반복 청취와 기존 클릭형 문항·평점은 유지한다. 완료자 판정은 해당 그룹의 전체 제출 수로 계산하며, 새로고침 후에는 서버에 저장된 완료 횟수와 제출 상태를 복원한다. 미제출 초안은 새로고침 복원 대상이 아니다. 새 회차는 기존 `backend/migrations/0006_five_method_listening.sql`·`0007_listening_repeat_plays.sql`의 테이블에서 회차 ID로 분리하므로 운영 DB 초기화·응답 삭제·새 마이그레이션은 필요하지 않다. 원음·처리 결과·기존 배정표와 응답은 보존한다.

`export/export_results.py`는 `export/paths.json`의 실제 저장 경로와 완료 지표·WAV 지문을 검증해 `website/public/dataset/`에 전달한다. 공개 경로 `data/clean`·`data/noise`·`data/mixed`·`outputs`는 유지한다. 이번 분석 그래프를 웹에 새로 연결하지 않는다.

```powershell
& .\.venv\Scripts\python.exe export/export_results.py
$env:PATH = "$PWD\.tools\node-v22.23.4-win-x64;$env:PATH"
& .\.tools\node-v22.23.4-win-x64\node.exe .\.tools\node-v22.23.4-win-x64\node_modules\npm\bin\npm-cli.js --prefix website run build
```

웹 검증·빌드는 `website/package.json`의 `npm run build`로 통일한다. 빌드는 내보낸 스냅샷만 사용하며 Python·연구 DSP를 호출하지 않는다. 배포에는 입력 171개와 SS·Wiener 후처리 1,152개, 신규·보존 청취평가용 BPF 35개, 총 1,358개 WAV를 포함한다. Butterworth 중간 음원 288개 전체는 로컬 결과와 내보낸 스냅샷에 보존하고 두 회차 모두에서 사용하지 않는 253개만 배포용 복사본에서 제외한다. 전처리 분석 그래프와 후처리 음원의 원래 바이트·SHA-256은 유지한다.

홈페이지 연구 흐름은 [collection/index.html](website/src/collection/index.html)의 15개 섹터로 구성한다: 실험자료, 원음·소음·합성음 분석, 전처리 설계·출력, SS·Wiener·Log-MMSE 후보별 설계·출력, STOI·ESTOI, 청취평가, 종합비교·결론. 미구현된 Log-MMSE는 결과를 만들지 않고 대기 상태로 표시한다.

macOS는 Node.js 22.23.4 준비 후 `website/`에서 `npm ci`, `npm run dev`를 실행한다. 별도 설치기나 실행 래퍼를 추가하지 않는다. 주소는 `http://localhost:5173/website/`다.

기존 응답 DB, `website/wrangler.local.json`, `.wrangler/local-collab/`, `.wrangler/state/`, `website/.openai/hosting.json`의 프로젝트 ID·D1·R2 연결을 유지한다. 배포는 별도 작업이다.

연구 입력·완료 분석·처리 결과는 공유한다. 도구·캐시·생성 웹 복사본·실행 DB·응답 백업·인증정보·before1123 전체는 공유에서 제외한다. 업로드 검사는 `scripts/check_git_upload.py`를 사용하며 자동 커밋·푸시는 하지 않는다.

## Butterworth 출력 후 E1·M2·M3 분석

완료된 Butterworth 두 회차를 명시해 실행한다. 기존 무필터 분석 및 웹 내보내기와 별도의 분석 회차가 생성된다.

```powershell
& .\.venv\Scripts\python.exe -m analysis.mkgraphs.run_butterworth_diagnostics --bpf1 experiment/pre/butterworth1result/20261124T143914Z-5b54dbe9 --bpf2 experiment/pre/butterworth2result/20261124T143946Z-c6588e16
```

C 계산기는 `analysis/mkgraphs/butterworth_diagnostics.c`, 실행·입력 지문·12문장 그룹 집계는 `run_butterworth_diagnostics.py`, 그림 렌더는 `plot_butterworth_diagnostics.py`가 담당한다. 프로젝트 TCC 실행파일은 `.cache/noise_analysis/`에 만든다. 수치·조건별 gzip JSON·코드 사본·manifest는 `analysis/results/signals/<회차>/`, 그래프 3장은 `analysis/graphs/12_Butterworth_후_E1_M2_M3_비교/<회차>/`에 저장한다. 현재 사용 회차·수치 정의·자료 관계는 [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md#2026-11-26-butterworth-출력-기반-e1m2m3-진단)에 기록한다.

계산 경로의 독립 검증은 다음 명령으로 실행한다.

```powershell
& .\.venv\Scripts\python.exe -m unittest discover -s code/tests/analysis -p test_butterworth_diagnostics.py -v
```

## OM-LSA + IMCRA 저자 MATLAB 비교

Butterworth 01 완료 회차의 144조건을 저자 MATLAB 코드로 처리한다. 후보의 설정·이름·기존 기본값 결과 등록은 [omlsa_imcra.json](code/config/omlsa_imcra.json)에서 관리한다. `OM_LSA_IMCRA01`은 저자 기본값, `OM_LSA_IMCRA02`는 기존 분석을 근거로 정한 한 프로젝트용 설계 후보다. 저자 원본은 `code/post/omlsa_imcra/reference/omlsa.m`, 출처·SHA-256·기본값 실행의 호환 범위는 `provenance.json`에 보존한다. MATLAB 실행 경로는 명시적으로 전달한다. Python은 입력 검증·후보 대입문 구성·MATLAB 호출·WAV 컨테이너 정리·지표 기록을 담당한다.

```powershell
& .\.venv\Scripts\python.exe code/post/run_research_omlsa.py --candidate OM_LSA_IMCRA02 --bpf1 experiment/pre/butterworth1result/20261124T143914Z-5b54dbe9 --matlab 'C:\Program Files\MATLAB\R2026b\bin\matlab.exe'
& .\.venv\Scripts\python.exe code/evaluation/calculate_metrics.py --omlsa-compare --omlsa01-result experiment/post/omlsa_imcra/bpf01/20261202T095055Z-aff6ed5e/result.json --omlsa02-result experiment/post/omlsa_imcra/OM_LSA_IMCRA02/bpf01/20261203T014242Z-655a662a/result.json
& .\.venv\Scripts\python.exe -m unittest discover -s code/tests -t code -p test_omlsa_reference.py -v
```

실행기는 저자 원본 SHA-256과 기본 대입문을 확인하고 02에서 선언한 5개 대입문만 바꾼 뒤 파일 내부 전용 호환 함수를 붙인다. 01의 본문은 그대로다. `parameters`·`parameter_edits`와 전체 설정·실제 실행용 MATLAB 소스를 회차에 보존한다. 매 WAV의 첫 출력에서 실제 MATLAB 변수 31개를 설정과 대조하고 불일치하면 중단한다. 제거된 `wavread`, GUI 진행 표시와 부재한 Signal Processing Toolbox의 기존 창 함수를 대체하고, `fwrite`는 범위 초과를 관찰한 뒤 MATLAB 내장 함수로 그대로 전달한다. Hamming은 기존 대칭 수식, Hanning은 양 끝이 0이 아닌 기존 `hanning(n)` 수식이다. 창 계수는 SciPy의 대칭 Hamming 및 `hann(n+2)[1:-1]`과 검산하며 설치된 Toolbox와의 실행 대조는 하지 않았음을 기록한다.

입력은 PCM 샘플이 같은 44바이트 헤더 사본으로 캐시에 둔다. 저자 코드가 실제 쓴 PCM 바이트를 그대로 보존하고 RIFF 길이만 정정한다. 마지막 미처리 0~127샘플을 채우지 않는다. 전체 144조건의 양자화 전 범위를 확인한 후에만 `experiment/post/omlsa_imcra/<후보>/bpf01/<회차>/`를 완료 저장한다. 최초 01의 기존 `omlsa_imcra/bpf01/<회차>/` 경로는 등록된 기존 결과로 보존한다. 자동 이득 변경·정규화·클리핑은 하지 않는다.

대응 비교는 두 처리 회차와 원본 소스·선언한 파라미터 변경·모든 산출물의 지문을 검증한다. 공통 BPF01과 필터 전 Clean의 ±0.5초 교차상관에서 지연 하나를 구해 01·02에 재사용하고, 동일한 Clean 구간에서 각각 STOI·ESTOI를 계산한다. `02−01`의 조건별 차이·12개 소음/SNR 그룹 평균·상승/하락 수와 코드 사본을 `experiment/evaluation/omlsa_imcra/comparison/<회차>/`에 저장한다. 계획은 144쌍·288개 WAV·576개 점수다. 기존 점수를 덮어쓰지 않는다. 최초 기본값의 BPF 대비 단독 평가는 기존 `--omlsa-imcra --omlsa-run-id 20261202T095055Z-aff6ed5e`로 재현할 수 있다. 완료 회차·실제 수량·설정 근거·자료 관계는 [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md#2026-12-03-om_lsa_imcra0102-설정과-대응-비교)에 기록한다.
