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

새 다섯 처리 방식 청취평가의 확정 기준은 [2026-11-28 기록](PROJECT_CONTEXT.md#2026-11-28-다섯-처리-방식의-청취평가-구현-요청)을 따른다. `.venv/Scripts/python.exe code/evaluation/select_listening_study.py`는 기존 음원 60개와 배정 분포·지표 연결을 검사하고 36개 미측정 지표를 보고한다. `--write`를 추가하면 활성 회차 `experiment/listening/five-methods-20261128-v2/`에 고정 `assignment.json`·`listening_test_manifest.csv`를 저장한다. 기존 배정과 다르면 덮어쓰지 않고 중단한다. 음원이나 기존 계산 결과를 변경하지 않는다. 새 설문도 기존 객관식 4문항·4지선다+모르겠음과 평점 2항목을 모두 클릭으로 응답하며 주관식 입력을 받지 않는다. 배정 검증은 `.venv/Scripts/python.exe -m unittest discover -s code/tests/evaluation -p test_listening_study.py -v`로 실행한다.

`export_results.py`는 선정 배정표를 전달하고 웹 빌드는 이를 서버 전용 스냅샷에 포함한다. 참가자는 `/website/listening-study.html?group=1`부터 `group=5`까지의 주소에서 이름·ID 입력이나 로그인 없이 평가 시작 버튼으로 참여한다. 같은 브라우저의 익명 토큰으로 순서·진행 상태를 이어간다. 평가 화면에 메인·분석 이동 링크를 두지 않으며 주소 수동 변경은 제한하지 않는다. `/website/listening-study-admin.html`에서 연구자로 로그인한 뒤 최초 `이 계정으로 평가 관리 시작`을 누른다. 관리 키는 그 브라우저에 보관하므로 같은 계정·브라우저를 유지한다. 이 화면에서 그룹별 QR·현황·원응답·수동 검토·분석 필터·CSV/JSON 다운로드를 사용한다. 반복 청취는 횟수 제한이 없고 응답 소요 시간은 첫 재생 완료부터 제출까지의 ms다. 새로고침해도 완료 횟수와 제출 상태를 유지한다. 참가자 화면은 기존 설문지의 카드형 선택지와 기본 오디오 플레이어를 재사용한다. 반복 완료 기록은 backend/migrations/0007_listening_repeat_plays.sql로 추가하며 이전 응답과 재생 기록을 보존한다. 새 응답의 playback_policy는 repeat-allowed-v1이고 이전 응답은 single-play-v1로 구분한다. 새 D1 테이블은 `backend/migrations/0006_five_method_listening.sql`로 추가하며 기존 응답 테이블을 변경하지 않는다.

`export/export_results.py`는 `export/paths.json`의 실제 저장 경로와 완료 지표·WAV 지문을 검증해 `website/public/dataset/`에 전달한다. 공개 경로 `data/clean`·`data/noise`·`data/mixed`·`outputs`는 유지한다. 이번 분석 그래프를 웹에 새로 연결하지 않는다.

```powershell
& .\.venv\Scripts\python.exe export/export_results.py
$env:PATH = "$PWD\.tools\node-v22.23.4-win-x64;$env:PATH"
& .\.tools\node-v22.23.4-win-x64\node.exe .\.tools\node-v22.23.4-win-x64\node_modules\npm\bin\npm-cli.js --prefix website run build
```

웹 검증·빌드는 `website/package.json`의 `npm run build`로 통일한다. 빌드는 내보낸 스냅샷만 사용하며 Python·연구 DSP를 호출하지 않는다. 배포에는 입력 171개와 SS·Wiener 후처리 1,152개, 청취평가용 BPF 24개, 총 1,347개 WAV를 포함한다. Butterworth 중간 음원 288개 전체는 로컬 결과와 내보낸 스냅샷에 보존하고 선정되지 않은 264개만 배포용 복사본에서 제외한다. 전처리 분석 그래프와 후처리 음원의 원래 바이트·SHA-256은 유지한다.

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
