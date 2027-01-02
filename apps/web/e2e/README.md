# Web App E2E Tests

Fullstack end-to-end tests for the Shumai web app. They run against a real backend
(pgvector container + local S3 storage) served on `http://localhost:5200` and are
executed with Playwright via `bun run test:e2e:app`.

## Structure

```
apps/web/e2e/
├── fixtures.ts          # prisma / owner / project / file fixtures
├── serve.ts             # starts the test DB container + web app
├── global-teardown.ts   # stops the container and cleans up storage
├── helpers/
│   ├── auth.ts          # signup / auth-state injection helpers
│   ├── project.ts       # project creation helpers
│   ├── media.ts         # seeking and drawing assertions
│   ├── files.ts         # share link API helpers
│   ├── team.ts          # team member seeding helpers
│   └── ui.ts            # common UI flows (signup, login, members dialog)
└── tests/<domain>/      # domain-scoped specs (auth, team, project)
```

## Fixtures

- `prisma` — auto fixture that truncates all tables before each test. Also the
  direct way to read/write DB state for assertions and seeding.
- `owner` — an authenticated team owner (seeded through the API), with the session
  cookie and auth state injected into the browser context, ready for the test to navigate to its starting page.
- `project` — `owner` plus a project created through the API (`projectId`,
  `projectName`).
- `file` — `project` plus a seeded processed file asset in the project root
  (`fileId`, `fileName`). The media kind is configurable per test via
  `fileOptions` (default `binary`):

  ```ts
  // default binary file (no extension, no proxy)
  test('...', async ({ file }) => {})

  // type-scoped file for future viewer/transcode tests
  test('...', { fileOptions: { mediaType: 'image' } }, async ({ file }) => {})
  ```

  | mediaType | filename | notes |
  |---|---|---|
  | `binary` (default) | `test-file-<ts>` | never transcoded, no proxy |
  | `text` | `test-file-<ts>.txt` | gets a PDF proxy in real usage |
  | `image` | `test-file-<ts>.png` | |
  | `video` | `test-file-<ts>.mp4` | |
  | `pdf` | `test-file-<ts>.pdf` | |
  | `audio` | `test-file-<ts>.wav` | |

## Test Cases

### auth
| Test | File |
|---|---|
| Sign up as the first user and become the team owner | `tests/auth/signup.spec.ts` |
| Ask for a name at sign-up instead of using the email address | `tests/auth/signup.spec.ts` |
| Log in with existing credentials | `tests/auth/login.spec.ts` |
| Show error when accessing reset-password page without token | `tests/auth/reset-password.spec.ts` |
| Reset password with valid token and allow logging in with new password | `tests/auth/reset-password.spec.ts` |

### team
| Test | File |
|---|---|
| Owner generates a team invitation using the configured site or browser origin and the invitee joins | `tests/team/invite-member.spec.ts` |
| Owner removes a member via the members dialog; the membership is deleted from the DB | `tests/team/remove-member.spec.ts` |
| Owner changes a team member role in the members dialog and permissions update | `tests/team/change-member-role.spec.ts` |
| Owner crops, saves, previews and resets branding, on sign-in pages, browser icons and printed comments while preserving the original share header | `tests/team/branding.spec.ts` |
| Owner configures team operations, opts into a Kanban tool, verifies CLI access and restores defaults | `tests/team/operations-settings.spec.ts` |
| Owner manages resource quotas in settings and resets usage from the dashboard | `tests/team/quotas-settings.spec.ts` |
| Video Transcoding scrolls with its heading, opens at the top after changing tabs, shows seven cards, saves original video reuse and 10-bit mode by click or keyboard, and preserves proxy quality and independent H.264 and HEVC acceleration choices after reload, including changes reversed during a save | `tests/team/transcode-settings.spec.ts` |
| Owner creates an API token that is shown once, listed by hint, and authenticates API calls | `tests/team/api-tokens.spec.ts` |
| Session logs scroll through long messages and expanded records with the usage footer pinned and the token breakdown available on desktop and narrow screens | `tests/team/agent-session-logs.spec.ts` |
| Provider cards open the editor by click and keyboard, keep menu actions independent, and show a scrollable model preview on desktop and mobile | `tests/team/provider-model-refresh.spec.ts` |
| Changing the delivery folder while another request assigns the task checks the new assignee’s access | `tests/team/kanban-task-editor.spec.ts` |
| Select a delivery project on a normal team task, switch task types, open the destination link and clear it without changing scope | `tests/team/kanban-task-editor.spec.ts` |
| Create a project task without a folder, filter the board and move the task to team scope | `tests/team/kanban-task-editor.spec.ts` |
| Kanban tasks open in a phone sheet with tabs that preserve edits and drafts, and open in a two-column editor on desktop | `tests/team/kanban-task-editor.spec.ts` |
| The Kanban task sheet fills the space above the phone keyboard and keeps long descriptions visible and editable | `tests/team/kanban-task-editor.spec.ts` |
| A linked task opens in a phone sheet over the asset dialog and supports the delivery folder picker | `tests/team/kanban-task-editor.spec.ts` |

### project
| Test | File |
|---|---|
| Owner creates a project with a cover image | `tests/project/create-project.spec.ts` |
| Owner opens project cards in new tabs with middle-click and modifier-click | `tests/project/open-in-new-tab.spec.ts` |
| Owner opens a folder card and a file row in new tabs from the context menu | `tests/project/open-in-new-tab.spec.ts` |
| Owner opens the transcript action when available, searches for both Chinese scripts and English without resizing the dialog, tracks progress across a refresh, and reuses the project status across folders | `tests/project/generate-transcripts.spec.ts` |
| Owner uploads a file or an unsupported file via the "Upload File" context menu action | `tests/project/upload-file.spec.ts` |
| Oversized local uploads show a scrollable alert dialog on desktop and mobile and leave the folder empty | `tests/project/upload-file.spec.ts` |
| Owner deletes a file, finds it in recently deleted, and restores it | `tests/project/delete-restore.spec.ts` |
| Owner deletes a folder and still sees its contents preview and countdown in recently deleted | `tests/project/delete-restore.spec.ts` |
| Owner deletes a version stack and restores it from recently deleted | `tests/project/delete-restore.spec.ts` |
| Owner creates a share link from a file context menu, edits it in the quick dialog, and verifies the same URL in advanced settings and the Shares list | `tests/project/create-share-link.spec.ts` |
| Owner creates a share link and adds to an existing share link from media view | `tests/project/create-share-link.spec.ts` |
| Owner protects a share with a password; guests must enter it to view | `tests/project/share-password.spec.ts` |
| Guests can unlock a protected printable comments link directly | `tests/project/share-password.spec.ts` |
| Public page views and share activity appear in both management sidebars | `tests/project/share-activity.spec.ts` |
| Opening a direct historical version link records the selected version | `tests/project/share-activity.spec.ts` |
| Uploads, thumbnails and share pages load from a second address of the same server, while copied download links keep the configured one | `tests/project/second-address.spec.ts` |
| Concurrent public opens count every view and deduplicate matching activity | `tests/project/share-activity.spec.ts` |
| Owner creates a collection from the sidebar; the collection shows project files | `tests/project/create-collection.spec.ts` |
| Owner generates a project invitation using the configured site or browser origin and the member only sees the invited project | `tests/project/invite-member.spec.ts` |
| Owner changes a project member role in the members dialog and permissions update | `tests/project/change-member-role.spec.ts` |
| Owner adds team member to project with role override and permissions enforce project role | `tests/project/role-override.spec.ts` |
| Owner deletes a member from project via the members dialog and project access is revoked | `tests/project/remove-member.spec.ts` |
| Owner drags a file into a folder and a folder into another folder | `tests/project/move-folder-file.spec.ts` |
| Owner drags a file onto another file to create a version stack, then adds a third version | `tests/project/version-stack-add-version.spec.ts` |
| Owner manages version stack: removes version from 3-version stack | `tests/project/version-stack-manage.spec.ts` |
| Owner opens the menu for a long filename without overflow and removes a version, dissolving the two-version stack | `tests/project/version-stack-manage.spec.ts` |
| Dissolving a shared version stack renders the remaining standalone file name on the share page | `tests/project/version-stack-manage.spec.ts` |
| Moving a shared file into a shared version stack leaves only 1 stack card on the share page | `tests/project/version-stack-manage.spec.ts` |
| Owner searches the file list by Chinese, Japanese, and Korean name keywords | `tests/project/search-file-list.spec.ts` |
| Owner searches by English keyword, then narrows results by size | `tests/project/search-file-list.spec.ts` |
| Owner finds similar media and filters the results by type | `tests/project/search-file-list.spec.ts` |
| Owner previews matched video ranges in both search dialogs | `tests/project/search-file-list.spec.ts` |
| Owner submits a resized image with filters and can remove the attachment | `tests/project/search-file-list.spec.ts` |
| Owner saves a search result as a collection | `tests/project/save-search-collection.spec.ts` |
| Image share with watermark + download disabled: no download buttons on public list/detail pages, watermarked proxy served, download-url rejected | `tests/project/share-watermark-no-download.spec.ts` |
| Video share with watermark + download disabled: no download buttons on public list/detail pages, watermarked proxy served, download-url rejected | `tests/project/share-watermark-no-download.spec.ts` |
| Owner views a file and it appears in recents | `tests/project/recents.spec.ts` |
| Owner archives a file to archive storage and restores it back to main storage | `tests/project/archive-restore.spec.ts` |
| Owner opens Copy submenu in context menu and copies file name | `tests/project/copy-menu.spec.ts` |

### file
| Test | File |
|---|---|
| Create a comment on a binary file | `tests/file/binary-comment.spec.ts` |
| Upload a txt file, wait for transcode, and create a comment with draw | `tests/file/txt-draw-comment.spec.ts` |
| Upload an image file, wait for transcode, and create a comment with draw | `tests/file/image-draw-comment.spec.ts` |
| Play a completed video review copy after a later encode fails | `tests/file/video-draw-comment.spec.ts` |
| Upload a video file, wait for transcode, and create a comment with draw at a non-zero timestamp | `tests/file/video-draw-comment.spec.ts` |
| Open a clustered video comment outside the first page, see its markup, and remember timecode sorting | `tests/file/video-draw-comment.spec.ts` |
| Read and search saved video transcripts, switch to Traditional Chinese, resize the desktop panel, jump to a segment, pause and resume playback following through manual scrolling and sync, and check mobile and version-stack behavior | `tests/file/view-transcript.spec.ts` |
| Edit video transcript text inline, verify playback pauses and timestamps survive a blank edit, retry a failed save, and check reviewer permissions | `tests/file/view-transcript.spec.ts` |
| Generate a transcript from the empty video detail transcript panel when transcription is enabled, poll single-file status, handle failed jobs, transition to saved segments, and hide the toggle for reviewers | `tests/file/view-transcript.spec.ts` |
| Upload an audio file, wait for transcode, and create a comment at a non-zero timestamp | `tests/file/audio-timestamp-comment.spec.ts` |
| Create internal and public comments, verify internal comments are hidden on public share links | `tests/file/internal-comment-and-edit.spec.ts` |
| Guest comments across shares on desktop and mobile, cancelled prompts, stale sessions, annotated video replies, password and network errors, and bounded retries | `tests/file/guest-comments.spec.ts` |
| Author edits comment text, switches to internal, removes timestamp, and updates attachments | `tests/file/internal-comment-and-edit.spec.ts` |
| Show preparing cards both before and after the video poster is available | `tests/file/processing-preview.spec.ts` |

## Conventions


- Seed data via fixtures/API/DB; use the UI only for the flow under test.
- Each test truncates all tables via the auto `prisma` fixture, so fixtures must
  create their data per-test.
- App projects run with `workers: 1` because all tests on a runner share one database. CI splits Firefox and WebKit across two isolated runners each, with one job for Chromium.
- Every new test case MUST be documented in this README.
