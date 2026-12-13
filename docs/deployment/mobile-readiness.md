# Stockwise Mobile Readiness

This checklist is the release gate for the shared web/Capacitor application.

## Production endpoint

The production Android build compiles the API endpoint into the Vite bundle using:

`VITE_STOCKWISE_API_BASE=https://stockwise-api-li1n.onrender.com`

Native builds prefer this packaged endpoint over a URL previously saved on the device. Do not put Supabase credentials or service-role keys in Vite variables or Android assets.

## GitHub Actions outputs

- Branch and pull-request builds produce a debug APK for internal testing.
- A version tag such as `v1.0.0` produces a signed release APK and attaches it to a GitHub Release.
- Artifact names use the workflow run number, not `github.ref_name`, because pull-request refs can contain a slash.

## Required GitHub Actions repository secrets for signed releases

Configure these under Repository Settings → Secrets and variables → Actions → New repository secret:

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Base64-encoded Android upload/release keystore |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Key alias |
| `ANDROID_KEY_PASSWORD` | Key password |

Keep the keystore and passwords outside the repository. Back up the keystore securely; losing it can prevent publishing compatible updates under the same Android application identity.

A version tag intentionally fails before publishing if any signing secret is missing. This prevents accidentally publishing an unsigned debug APK as a production release.

## Manual device acceptance matrix

Run this on at least one physical Android phone and one tablet:

1. Install a fresh APK. Confirm no server URL entry is required.
2. Sign in with the same Stockwise account used on the web app.
3. Create an item on Android and verify it appears on the web app.
4. Edit/reconcile the item on the web app and verify the update appears on Android.
5. Capture a photo and select an image from the gallery; verify upload and retrieval from both clients.
6. Record voice intake; verify microphone permission, transcription and AI field population.
7. Queue an allowed mutation while offline, force-close/reopen the app, reconnect, and verify it syncs once.
8. Verify the pending queue clears only after server acknowledgement.
9. Verify the same workflows on web and Android at phone, tablet and desktop widths.

## Database validation

The standard CI suite uses isolated SQLite test databases. It is not proof of PostgreSQL runtime compatibility. PostgreSQL integration testing must use a dedicated non-production database or isolated test project/schema with explicit credentials supplied through CI secrets. Do not seed test records into the live Stockwise inventory.

## Release gate

Do not merge the deployment PR or create a production version tag until:
- CI passes on the final commit.
- PostgreSQL integration checks pass in an isolated environment.
- The physical-device matrix passes.
- A signed APK is generated and installed successfully.
