# BITSQuant Assess

The desktop app for proctored Quant Club assessments on Windows, macOS and Linux. Members open it from an assessment page on bitsquant.org. It cannot open an assessment by itself.

The server side is in the website repository: see `docs/SECURE_APP.md` there for the flow, storage, limits and go-live steps.

## Develop

Needs Node.js 22.

```sh
npm ci
npm run dev      # app with live reload
npm run check    # types, lint and tests
```

Development builds register `bitsquant://` and accept links from `http://localhost`, so with the website running locally, **Open BITSQuant Assess** opens the development app. To point an installed copy at a local site, start it with `BITSQUANT_ASSESS_ALLOW_LOCAL=1`. It then shows a "Test server" banner.

## Release

GitHub builds every installer, including macOS, which can only be built on a Mac.

1. Put this folder in its own GitHub repository. The installers must be downloadable by members, so make the repository public, or upload the files somewhere else.
2. Raise `version` in `package.json`, commit, then push a matching tag: `git tag v1.1.2 && git push --tags`.
3. The Release workflow checks that each packaged app is complete, opens it on Windows and macOS, then publishes four files with fixed names. Set `ASSESS_DOWNLOAD_URL` on the website to `https://github.com/OWNER/REPO/releases/latest/download`.

When a release contains a fix everyone needs, raise `MIN_APP_VERSION` in the website's `src/domains/secure-app.ts`. Older copies are then asked to update.

To build on your own computer: `npm run dist:win`, `dist:mac` or `dist:linux`. Files appear in `dist/`.

## Signing

The app is not signed with a paid certificate, so first launch shows a warning: SmartScreen on Windows (**More info**, **Run anyway**) and Gatekeeper on macOS (**System Settings, Privacy & Security, Open Anyway**). The website's install page explains both. To remove the warnings, join the Apple Developer Program, set `mac.identity` in `electron-builder.yml` and add notarization, and buy a Windows code signing certificate. On macOS without a Developer ID, members may have to grant Screen Recording again after each update.

## Structure

| Path | Purpose |
| --- | --- |
| `src/main/links.ts` | Accepts launch links for bitsquant.org only |
| `src/main/controller.ts` | Session, saving, heartbeat and handing in |
| `src/main/lockdown.ts` | Full screen, focus, shortcuts, displays, sleep and clock |
| `src/main/programs.ts` | List of blocked programs, virtual machine check |
| `src/main/spool.ts` | On-disk queue for recordings and events |
| `src/renderer/src/lib/capture.ts` | Camera, microphone, screen, face and sound checks |
| `src/renderer/src/screens/` | The screens members see |

The page has no access to Node.js, the session token or any other website. The token stays in the main process.

## Privacy choices

- Frames for the face check are examined on the member's computer and discarded. The content policy blocks the page from contacting anyone else, including the usage reports the face library tries to send.
- Running programs are compared with the list in `programs.ts` on the member's computer. Only matches are reported.
- The practice check records and sends nothing. It asks bitsquant.org for one page to test the connection.

## Third-party parts

Face detection uses [MediaPipe](https://github.com/google-ai-edge/mediapipe) (Apache 2.0). `src/renderer/public/face.tflite` is its short-range face detection model with input metadata added. Inter is under the SIL Open Font License, included as `Inter-OFL.txt`. KaTeX and React are MIT.
