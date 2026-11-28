# 가계부 — 스토어 출시 가이드

웹(HTML/CSS/JS)으로 만든 가계부를 **Capacitor**로 감싸 Android·iOS 앱으로 만든 프로젝트입니다.
Mac이 없어도 **GitHub Actions**가 대신 빌드해 줍니다.

```
www/                  ← 앱 본체 (웹 코드, 여기만 고치면 됨)
android/  ios/        ← 네이티브 프로젝트 (자동 생성, 거의 안 건드림)
assets/               ← 아이콘·스플래시 원본
.github/workflows/    ← android.yml / ios.yml / pages.yml 자동 빌드
capacitor.config.json ← 앱 ID·이름
```

앱에 들어간 네이티브 기능: 기기 저장소(Preferences), 매일 기록 알림, 백업 파일 공유 시트, 햅틱, 스플래시·상태바.
→ 애플 심사 4.2(“그냥 웹사이트 아님?”) 리젝 위험을 줄이는 용도이기도 합니다.

---

## 0. 출시 전에 바꿀 것

| 항목 | 위치 | 설명 |
|---|---|---|
| 앱 ID | `capacitor.config.json`, `android/app/build.gradle`, Xcode | 현재 `io.github.kiwoong1108.gagyebu`. **스토어에 한 번 올리면 영원히 못 바꿈** |
| 앱 이름 | `capacitor.config.json` `appName` | 스토어 등록명은 따로 정함. "가계부"는 이미 많아서 스토어 이름은 고유하게 (예: "OO 가계부") |
| 문의 이메일 | `www/privacy.html` | `YOUR_EMAIL@example.com` 교체 |

앱 ID를 바꿨다면: `android/app/build.gradle`의 `namespace`·`applicationId`, Android 패키지 폴더(`android/app/src/main/java/...`)도 같이 바꿔야 합니다. 제일 쉬운 방법은 `android/`, `ios/` 폴더 삭제 후 `npx cap add android && npx cap add ios && npx capacitor-assets generate` 재실행.

---

## 1. GitHub에 올리기 (공통)

1. GitHub에서 새 레포 생성 (예: `household-budget`, Public 권장 — Actions 무료 시간이 넉넉함)
2. 이 폴더를 그대로 push
3. **Settings → Pages → Source: GitHub Actions** 선택
4. Actions 탭에서 3개 워크플로가 돌아감
   - `Deploy web` → `https://kiwoong1108.github.io/household-budget/` 웹 버전 + **개인정보처리방침 URL**
     `https://kiwoong1108.github.io/household-budget/privacy.html` (두 스토어 모두 필수)
   - `Android build` → Artifacts에 **debug APK** (폰에 바로 깔아서 테스트)
   - `iOS build` → 키가 없으면 컴파일 확인만

---

## 2. Android — Google Play

### 2-1. 계정
- [Play Console](https://play.google.com/console) 가입, 등록비 **US$25 (1회)**, 신원 인증 필요
- ⚠️ 2023-11-13 이후 만든 **개인 계정**은 프로덕션 출시 전에 **비공개 테스트에 테스터 12명 이상이 14일 연속 참여**해야 함 → 친구 12명 Gmail 미리 모아두기

### 2-2. 업로드 키 만들기 (한 번만, 절대 잃어버리면 안 됨)
Java가 깔린 PC에서:
```bash
keytool -genkeypair -v -keystore release.jks -alias gagyebu -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 release.jks > release.b64     # macOS: base64 -i release.jks -o release.b64
```
`release.jks`와 비밀번호는 따로 안전하게 백업 (Git에 올리지 말 것 — .gitignore 처리됨).

### 2-3. GitHub Secrets 등록 (Settings → Secrets and variables → Actions)
| 이름 | 값 |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | release.b64 파일 내용 |
| `ANDROID_KEYSTORE_PASSWORD` | 키스토어 비밀번호 |
| `ANDROID_KEY_ALIAS` | `gagyebu` |
| `ANDROID_KEY_PASSWORD` | 키 비밀번호 |

→ Actions에서 `Android build` 다시 실행 → Artifacts에 **`.aab`** 생성 (버전코드는 실행 번호로 자동 증가)

### 2-4. Play Console에서
1. 앱 만들기 → 기본 정보, 무료
2. **앱 콘텐츠**: 개인정보처리방침 URL, 광고 없음, 데이터 보안 → "수집하는 데이터 없음", 콘텐츠 등급 설문, 타겟 연령
3. **스토어 등록정보**: 아이콘 512×512, 그래픽 이미지 1024×500, 휴대폰 스크린샷 2장 이상
4. **테스트 → 비공개 테스트** 트랙에 `.aab` 업로드 → 테스터 12명 이메일 등록 → 테스터들이 참여 링크로 설치 → **14일 유지**
5. 14일 후 **프로덕션 액세스 신청** → 승인되면 프로덕션 출시

---

## 3. iOS — App Store

### 3-1. 계정
- [Apple Developer Program](https://developer.apple.com/programs/) 가입, **연 US$99**
- Mac은 없어도 됨 (GitHub의 macOS 러너가 빌드)

### 3-2. 준비
1. [developer.apple.com → Identifiers](https://developer.apple.com/account/resources/identifiers) 에서 App ID 등록: `io.github.kiwoong1108.gagyebu`
2. [App Store Connect](https://appstoreconnect.apple.com) → 나의 앱 → 새로운 앱 (번들 ID 위에서 만든 것 선택)
3. App Store Connect → 사용자 및 액세스 → **통합 → App Store Connect API** → 키 생성 (역할: **Admin**)
   - `.p8` 파일 다운로드 (한 번만 받을 수 있음), Key ID, Issuer ID 메모
4. Team ID: developer.apple.com → Membership 에서 확인

### 3-3. GitHub Secrets
| 이름 | 값 |
|---|---|
| `APPLE_TEAM_ID` | 10자리 Team ID |
| `ASC_KEY_ID` | API Key ID |
| `ASC_ISSUER_ID` | Issuer ID |
| `ASC_KEY_P8_BASE64` | `base64 -w0 AuthKey_XXXX.p8` 결과 |

→ Actions → `iOS build` → **Run workflow** (upload 체크) → 자동 서명 후 App Store Connect로 업로드

### 3-4. App Store Connect에서
1. TestFlight에서 빌드 처리 완료 확인 (10~30분) → 본인 폰으로 테스트
2. 앱 정보: 카테고리 "금융", 개인정보처리방침 URL, **앱 개인정보 보호 → "데이터를 수집하지 않음"**
3. 스크린샷: 6.9인치 iPhone 필수 (1320×2868 등) — 시뮬레이터 없으면 웹 버전을 크롬 개발자도구 기기모드로 캡처해도 됨
4. 연령 등급 설문, 가격 무료 → 빌드 선택 → **심사 제출** (보통 1~3일)

심사 메모 예시: *"All data is stored locally on the device. No account or network is required. Native features: local daily reminder notifications, native share sheet for backup export, haptic feedback."*

---

## 4. 업데이트할 때
1. `www/` 수정 → push
2. Android: Actions가 새 AAB 생성 → Play Console에 업로드
3. iOS: `iOS build` 수동 실행 → 업로드 → 새 버전 심사 제출
4. 표시 버전 올리기: `android/app/build.gradle`의 `versionName`, `ios.yml`의 `MARKETING_VERSION`

## 로컬에서 웹만 확인하기
```bash
cd www && python3 -m http.server 8000   # → http://localhost:8000
```
