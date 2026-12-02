# NEXUS REMOTE — APK Artifacts Directory

Place your compiled and signed Android release binary here as:

`artifacts/apk/nexus-remote-release.apk`

Once present, the NEXUS REMOTE backend (`/api/apk/metadata` and `/api/apk/download`) automatically detects the binary, computes its real byte size and SHA-256 checksum, and enables the **Download Signed APK** button on the website.

## How to Generate the Real Signed APK

### Option A: Local / Android Studio / `./scripts/build-apk.sh`
```bash
./scripts/build-apk.sh
```
This compiles `android/` with Gradle (`assembleRelease`), signs the package with `apksigner`, writes `artifacts/apk/nexus-remote-release.apk`, and generates `artifacts/apk/apk-manifest.json`.

### Option B: GitHub Actions CI
Push this repository to GitHub and trigger the `.github/workflows/build-apk.yml` workflow to build and download `nexus-remote-release.apk` as a workflow artifact, then upload it into `artifacts/apk/` via the **Android APK** page (requires `NEXUS_ADMIN_TOKEN` configured in Secrets).
