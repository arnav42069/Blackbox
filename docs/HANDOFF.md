# BlackBox continuous development

State: active
Phase: 261 — Return coherent session snapshots
Issue: return-coherent-session-snapshots
Consecutive failures: 0
Lease owner: bb9ddc63-dcb0-4eac-ba89-a87340594d85
Lease expires UTC: 2026-12-19T22:40:31Z

## Next prompt

Re-read session after awaiting model availability. Compute the correct status from the same catalog if the model changed, then read goals and transcript. Verify concurrent model change and deletion.

## Phase 261 backlog

GET session currently combines pre-await metadata with post-await messages. A conflict refresh can show a stale model or deleted session.
1. Keep model availability consistent without extra provider requests.
2. Exercise changed selection, unavailable provider and deletion during lookup.

## Phase 260 results

Send reviewed prompt identity with browser retries. Build and 14 units passed. Three browser checks passed immediately and explicit retry passed after adding the alternate model to the fixture catalog.

## Phase 259 results

Reject a retry when the reviewed user message ID changed before arrival. Eight focused pytest cases passed including off-window IDs and same-text replacements.

## Phase 258 results

Refresh session and list on model conflicts without automatic resend. Build, 14 units and four Playwright cases passed including retained image and text for send and retry.

## Phase 257 results

Reject stale model expectations before service calls and distinguish session changes from busy conflicts. pytest storage, recovery, API and images passed 70 cases including matching and legacy requests.

## Phase 256 results

Check the retry source inside the write transaction. Seven focused pytest cases passed including a newer identical prompt and concurrent activity in a different session.

## Phase 255 results

Select the latest user message directly for retries. Five focused pytest cases passed including tied timestamps, session isolation and 1001 later assistant messages.

## Phase 254 results

Recheck session model and busy state after each send or retry model check. pytest storage, recovery, API and images passed 65 cases including model switches during capability and vision checks.

## Phase 253 results

Reject pending sends if their selected model changes during validation. Six targeted pytest API cases passed including a mid-check switch, no writes, invalid uploads and successful image delivery. Final pytest run of test_storage, test_receipt_recovery, test_api and test_images passed 63 cases. git diff --check clean.

## Phase 252 results

Validate images locally before contacting model services. pytest storage, recovery, API and images passed 62 cases with explicit no-call guards on invalid uploads.

## Phase 251 results

Read and encode current images sequentially on worker threads. pytest storage, recovery, API and images passed 62 cases including ordered images and cancellation before the next read.

## Phase 250 results

Number multiple draft images and describe removal controls. Build, 14 units and four Playwright checks passed including 360px layout, renumbering, wrapped previews and duplicate filenames.

## Phase 249 results

Explain partial image selections and first invalid position while keeping mixed paste atomic. Build, 14 units and four Playwright selection, paste, drop and retry cases passed.

## Phase 248 results

Identify invalid multipart images by position without filenames. pytest test_api -k image_validation passed four cases including oversized, invalid, non-file and unchanged single-file errors.

## Phase 247 results

Verify browser recovery from image storage rejection. Build and 14 units passed. Playwright checked one explicit retry with matching session, filename, bytes and text and cleared the error and draft on success.

## Phase 246 results

Sync the attachment directory before commit and preserve committed outcomes on close failure. pytest storage, recovery, API and images passed 56 cases including simulated sync failure and postcommit close failure.

## Phase 245 results

Verify failed uploads and clean retries at the API boundary. pytest test_api -k failed_image_upload passed both redirect timings with no leaked paths, partial records or duplicate prompts.

## Phase 244 results

Pin image writes and rollback to one open directory through message commit. Redirect regression failed before the fix. pytest storage, receipt recovery, API and images passed 52 cases including a failed write with a replaced directory.

## Phase 243 results

Reject linked attachments and artifacts during startup without modifying their targets. pytest test_storage, test_receipt_recovery, test_api, test_images and missing-directory CLI check passed 51 cases. Configured data root behavior remains unchanged.

## Phase 242 results

Read and remove relocated images only from current storage with matching generated names and media types. pytest storage, receipt recovery, API and images passed 48 cases including an untouched old copy.

## Phase 241 results

Preserve moved attachment filenames across retention and manual cleanup. Relocation regression failed before the fix. pytest test_storage and test_receipt_recovery passed 17 cases after.

## Phase 240 results

Serve bounded session previews from the validated reader with no-store caching. Corrected expected API error envelope. pytest storage, receipt recovery, API and images passed 47 cases including normalized JPEG and PNG.

## Phase 239 results

Reject missing or mismatched current image references before model delivery. pytest storage, receipt recovery, API and image suites passed 45 cases including historical lazy loading.

## Phase 238 results

Pin orphan scanning and removal to the same attachment directory. pytest test_storage, test_receipt_recovery and test_api passed 35 cases including root replacement and missing directories.

## Phase 237 results

Recheck age and status when deleting expired sessions and wait for successful deletion before cleanup. pytest test_storage, test_receipt_recovery and test_api passed 34 cases including two rejected deletes and eligibility changes.

## Phase 236 results

Limit manual deletion to owned attachment names after session removal. Focused pytest passed 14 cases including shared, external, orphan, ordinary and redirected files.

## Phase 235 results

Guard artifact cleanup during explicit session deletion. Focused pytest storage, recovery and API selection passed 12 cases including ordinary and linked roots.

## Phase 234 results

Confine retention artifact removal to generated IDs under a pinned directory. Available shallow history and create_session use lowercase UUID hex. Unknown formats skip file removal. pytest test_storage and test_receipt_recovery passed 12 cases.

## Phase 233 results

Skip orphan cleanup in symlinked attachment directories. All 11 storage and receipt recovery tests passed including redirected and ordinary cleanup.

## Phase 232 results

Preserve shared and unrelated files when sessions expire. New regression failed before the fix. All 10 storage and receipt recovery tests passed after removing direct stored-path deletion.

## Phase 231 results

Verify both restored and replacement defaults at save time. Build, 14 units and two save browser cases passed with one explicit write and the session model unchanged.

## Phase 230 results

Restore a missing saved default without losing unrelated edits. Build, 14 units and five target and fallback browser checks passed including keyboard focus and probe target.

## Phase 229 results

Explain unlisted defaults and empty model lists. Build, 14 units and the missing, empty and recovered list browser scenario passed after correcting the selector locator.

## Phase 228 results

Retry failed or cancelled model list reads without repeating probes. Build, 14 units and five browser checks passed after narrowing an ambiguous alert locator. Cancellation kept the result and recovery used one POST.

## Phase 227 results

Describe saved context when editing probe settings. Build, 14 units and 12 transport and target browser checks passed including draft preservation and zero writes.

## Phase 226 results

Hide nonpositive context metadata independently. Build, 14 units and the catalog and probe browser case passed.

## Phase 225 results

Verify cancelled probes across model targets. Recovered browser run passed all four target and stop-waiting checks with no extra reads or writes in the new case.

## Phase 224 results

Allow a separate default model probe without changing the session. Build, 14 units and four browser tests passed with explicit target switching, preserved draft, one probe and no PATCH.

## Phase 223 results

Expose the capability check target as the button description. Build, 14 units and browser assertions for initial and changed descriptions and a single explicit probe passed.

## Phase 222 results

Report invalid model lists inside Settings after a successful probe. Build, 14 units and six browser checks passed including malformed catalog, disconnected refresh and fallback handling.

## Phase 221 results

Show unverified saved vision fallback without making it selectable. Build, 14 units, five vision regressions and two fallback tests passed after checking native option disabled state with CSS. Clearing saves null and unrelated edits retain the name.

## Phase 220 results

Prevent blank required numeric preferences from becoming zero. Build, 14 units and 23 browser checks passed including explicit zero, nullable output tokens and concurrent preferences.

## Phase 219 results

Direct keyboard recovery to the available retry control. Build, 14 units and six browser checks passed with empty and offline catalogs, deliberate focus movement and verified recovery.

## Phase 218 results

Clarify pending and offline service guidance. Build, 14 units and five browser checks passed covering delayed preflight, existing service instructions and connected empty catalogs.

## Phase 217 results

Distinguish catalog failures from service outages and remove duplicate alerts. Build, 14 units and nine browser checks passed with invalid catalogs, offline recovery and blocked submissions.

## Phase 216 results

Align Retry last message with RUN availability. Build, 14 units and eight browser checks passed including blocked retry and recovery, uncertain receipts, navigation and pairing expiry.

## Phase 215 results

Block submission when the saved model is absent from a populated catalog. Build, 14 units and 11 browser checks passed including manual recovery without writes, automatic recovery, vision checks and explicit model selection.

## Phase 214 results

Explain connected empty catalogs and block submission until a model is installed. Prior empty banner test failed. Build, 14 units and ten browser checks passed including Enter, retry and invalid catalogs.

## Phase 213 results

Clear stale manual catalog errors on recovery. Reproduced a visible stale preflight error on 2f27f74. Dedicated dismissible state leaves other errors untouched and resets at pairing expiry. Build, 14 units and five browser checks passed.

## Phase 212 results

Offer immediate manual recovery for unknown saved model status. Build, 14 units and four browser tests passed including focus restoration, draft preservation and offline recovery.

## Phase 211 results

Keep missing model refresh available without a usable message. Build, 14 units and seven browser checks passed. Three strengthened refresh assertions also passed with history intact and zero PATCH requests.

## Phase 210 results

Guard restored model alternatives against malformed lists. Build, 14 units and three restored model tests passed with valid, string and mixed alternatives, explicit model selection and preserved transcript.

## Phase 209 results

Reject unknown preference keys before editing or reconciling. Build, 14 units and four browser checks passed including recovery without duplicate writes.

## Phase 208 results

Validate model names and keep-alive choices against backend constraints. Build, 14 units and six browser checks passed including 160 supplementary characters, invalid catalog retry and reconnect.

## Phase 207 results

Validate numeric preference bounds before applying responses. Reproduced Settings enabled on invalid retention before fix. Build, 14 units and 9 browser tests passed including reconnect at bounds and all seven overlapping preference orders.

## Phase 206 results

Keep required Settings numbers blank while editing. Reproduced zero insertion on the prior UI. Build, 14 units and the new keyboard browser test passed with no invalid writes and one typed save.

## Phase 205 results

Handle malformed cached capability diagnostics safely. Reproduced a conversion error on 64c75d2. Build, 14 units and 30 catalog and selection checks passed, then both blank and missing message cases passed.

## Phase 204 results

Reject incomplete model checks before rendering or catalog refresh. Baseline a653888 failed once. Build, 14 units and 24 Settings checks passed including invalid responses and successful retry. Previous integrated Settings run passed 23 checks.

## Phase 203 results

Verify independent list timeout while a model check remains pending. Build, 14 units and both concurrency checks passed. Retention survived with focus restored and zero preference writes. Broader Settings suite underway.

## Phase 202 results

All 26 Settings and composition tests passed on the 31b7dae build. Separate concurrent cancellation case also passed. Physical IME verification remains separate.

## Phase 203 backlog — Independent concurrent checks

Goal: stopping a model check must not cancel an independent Settings read. Both can run together and now use separate controllers.
1. Done. Hold both mocked responses, stop waiting for the model, release the list and verify both status messages. Passed on 31b7dae with mocked requests.
2. Verify the opposite ordering with a simulated read timeout while a model check remains pending. Confirm Stop waiting remains usable, retention edits persist and no write occurs.

## Phase 201 results

Cover success and failure when a model check ends. All four browser cases passed on the 31b7dae frontend. The 52-case Settings and startup run also passed on the earlier timeout build.

## Phase 200 results

Restore focus after pending model controls disappear. Baseline ffd2486 lost focus in both cases once. Build, 14 units and seven browser cases passed after grouping dynamic content and recovering displaced focus.

## Phase 199 results

Bound Settings list reads using the workspace timeout. One baseline timeout failure on 2e0754e. Build, 14 units, mocked timeout, retry and cancellation passed. All 52 Settings and startup cases passed on the timeout build.

## Phase 198 results

Validate Settings profile summaries before rendering. Non-array JSON raised a map error once on 1906816. Build, 14 units and 13 browser checks passed including invalid data, retry and draft preservation.

## Phase 197 results

Allow users to stop waiting for a model check or its catalog refresh without discarding edits. Build, 14 units and 15 Settings browser checks passed including manual retry and focus recovery. Browser cancellation does not guarantee server cancellation.

## Phase 196 results

Cancel browser checks when Settings closes. Both baseline cancellation assertions failed once at e7a00db. Build, 14 units and all 12 Settings transport and pending focus tests passed including expiry and fresh pairing.

## Phase 195 results

Recovered e7a00db build, 14 units and 20 integrated Settings and focus browser cases passing. Physical IME checks separate.

## Phase 194 results

Focus Cancel before disabling either pending check. Model-only batch passed four checks. Corrected a stale test variable after one failed parameterized run. Final build, 14 units and all four pending focus, profile lookup and save checks passed with mocked requests.

## Phase 193 results

Ignore repeat keydowns so a held Escape dismisses only Settings. Two baseline failures resolved. Build, 14 units and 18 targeted browser tests passed including fresh dismissal and draft preservation.

## Phase 192 results

Install the listener before focusing Settings in a layout effect. Immediate Escape, stacked dismissal and pending saves passed in the 18-case batch.

## Phase 190 results

Build, 14 units and all 69 combined drawer, approval docking and workspace panel cases passed on the starting frontend at 92dfd1c including both manual directions and external focus.

## Phase 191 results — Preserve edits during text composition

Goal: cancelling input method composition must not also close Settings or a workspace drawer. Composer Enter and divider keyboard handlers check isComposing, but global Escape and the modal Escape handler do not.
1. Exact prompt — Dispatch composing and already-cancelled Escape in Settings with an unsaved retention edit and in the composer with a drawer open. Verify focus, values and visibility persist, then verify ordinary Escape still dismisses.
2. Check other Escape listeners for the same gap, protect drag previews and disclosures, and run regression coverage. Synthetic events do not substitute for hardware IME verification.
3. At 92dfd1c three baseline failures in one run. Settings dismissed for composing and already-handled keys, Activity dismissed during composition. Already-handled drawer check passed. Shared keyboard.ts adds isDismissKey for all four handlers. Build, 14 units and 15 focused browser checks passed. Composition failures reset to zero. Physical IME behavior remains unverified.

## Phase 189 results

Record automatic Activity focus on entry. Return to review after dismissal or the toolbar on docking. Build, 14 units and 14 targeted browser checks across two batches passed, including external focus, keyboard dismissal, docking, pairing and immediate Escape.

## Phase 186 results

At 994f187 the frontend build, 14 units, all 60 workspace-panels and drawer-escape checks and five separate docking repetitions passed. Earlier four layout integration tests passed. Physical testing and sign-off remain separate.

## Phase 187 results — Immediate disclosure dismissal

Goal: keyboard users can dismiss Terminal / Chat and Session tools from the moment they expand. Both use passive listeners. MutationObserver probes at 390px reproduced missed Escape for each at a9550ff (one failure each).
1. Registered dismissal during layout. Both immediate Escape regressions passed at 390px along with build and 14 units. Mobile suite complete.
2. All nine mobile-terminal and disclosure checks passed including deletion cancellation. Physical testing and release sign-off remain separate.

## Phase 188 results — Drawer state after pairing expiry

Goal: start a new pairing with no drawer carried over from a previous workspace. The expiry handler clears layout requests but retains drawer and opener references.
1. Exact prompt — Open Activity and Sessions separately at 390px, dispatch pairing expiry, use rePairFixture and assert each drawer starts closed. Reopen and verify Escape restores the opener.
2. If reproduced, clear stale drawer and focus references on expiry. Preserve saved widths, automatic approval handling and normal keyboard behavior. Run the drawer and expiry checks.
3. At 994f187 Activity stayed open after pairing again. Sessions passed. Expiry handler clears opener, lastPanelFocus, resizingTrigger and drawer. Build, 14 units and nine focused drawer and expiry tests passed. Expiry failure count reset to zero.

## Phase 185 results

Expose keyboard instructions and Escape hints on both dividers. Build, 14 units, three browser checks and diff check passed including collapsed descriptions.

## Phase 184 results

Preserve modified browser keyboard shortcuts on separators. Build, 14 units, four browser checks and diff check passed.

## Phase 183 results

Ignore composing keys and repeated divider toggles while preserving repeated arrow resizing. Build, 14 units, five browser checks and diff check passed.

## Phase 182 results

Discard interrupted drags on blur and document hiding. Build, 14 units and seven browser checks passed including simulated lifecycle events and follow-up drags. Diff check passed.

## Phase 181 results

Support Escape to cancel divider previews with shared cleanup. Build, 14 units and nine browser checks passed including drawer shortcuts, touch and both sides. Diff check passed.

## Phase 180 results

Cancel stale drag geometry on keyboard edits and restored widths. Build, 14 units and six browser checks passed including touch and responsive resizing. Diff check passed.

## Phase 179 results

Cancel and repaint active divider drags on viewport changes. Build, 14 units and six browser checks passed, including both divider sides and follow-up drags. Diff check passed.

## Phase 178 results

Restore focus after asynchronous panel collapse. Recovered build, 14 unit and ten browser passes. Diff check passed. Optional independent review was interrupted by usage limits.

## Phase 177 results

Allow explicit read-only layout recovery. Build, 14 units, six browser checks and three held retries passed including null response, resize, expiry, keyboard activation and retained draft. Diff check passed.

## Phase 176 results

Remove stale warnings on a new resize while keeping delayed feedback. Build, 14 units, five browser checks including moved focus during retry and diff check passed.

## Phase 175 results

Offer explicit layout save retry after an unconfirmed write. Build, 14 units, seven browser tests including held duplicate activation, retained draft and recovery plus diff check passed.

## Phase 174 results

Require matching widths and collapsed flags before accepting a layout confirmation. Build, 14 units, ten browser checks and diff check passed including missing and mismatched receipts.

## Phase 173 results

Show delayed save status after 15 seconds while keeping writes serialized. Build, 14 units, five browser tests and diff check passed including pending expiry and ordered completion.

## Phase 172 results

Bound layout reads to 15 seconds with independent cancellation. Build, 14 units, five browser checks and diff check passed including timeout followed by a successful save.

## Phase 171 results

Explain unavailable or malformed saved layout reads without exposing details or migrating over them. Build, 14 units, six browser checks including stale read suppression and diff check passed.

## Phase 170 results

Explain unconfirmed layout saves with browser fallback status, retained focus and expiry cleanup. Build, 14 units and two batches of four browser checks passed including blocked storage and coalesced writes. Diff check passed.

## Phase 169 results

Bound preference reads at 64 KiB. Four layout integration tests and diff check passed including exact boundary, oversized preservation and valid width extremes.

## Phase 168 results

Return a stable save error on filesystem failure. Three layout integration tests and diff check passed including recovery and preservation of previous data.

## Phase 167 results

Keep invalid layout contents private and distinguish read failure from missing data. Both layout integration tests and diff check passed, including stored width limits and non-file paths.

## Phase 166 results

Project both panels onto supported fields before migration or browser persistence. Build, 14 units, three browser checks covering both directions and malformed widths plus diff check passed.

## Phase 165 results

Require a live layout controller during pairing teardown. Build, 14 units, five browser checks including a same-turn expired resize and re-pair plus diff check passed.

## Phase 164 results

Coalesce pending resizes into the latest full layout. Build, 14 units and five browser tests passed including delayed success, server failure and expiry. Diff check passed.

## Phase 163 results

Discard queued layout saves at pairing expiry and cancel stale layout requests. Build, 14 units and three browser checks passed including held writes across re-pairing. Diff check passed.

## Phase 162 results

Restore Activity toolbar focus when widening removes the pending review action. Approval stays pending. Build, 14 units, seven responsive browser tests and diff check passed.

## Phase 161 results

Keep focus inside a drawer when its focused row remains visible after docking. Build, 14 units, 3 browser checks covering docking, Escape and pending review plus diff check passed.

## Phase 160 results

Restore the visible panel control when a focused resize handle disappears. Build, 14 units, 8 browser tests including width preservation and diff check passed.

## Phase 159 results

Choose a visible panel opener across phone and tablet widths. Fixed phone review button priority and corrected the tablet accessible-name assumption. Build, 14 units and 5 focused browser checks passed after fixes. Diff check passed.

## Phase 158 results

Restore toolbar focus when widening removes a focused edge opener. Build, 14 units, 8 responsive browser checks and diff check passed.

## Phase 157 results

Recover keyboard focus when docked panels narrow. Build, 14 units and 7 browser checks passed including retained draft, untouched composer and pending approval. Diff check passed.

## Phase 156 results

Verify focus recovery across desktop and narrow Sessions layouts. Both browser cases passed including Escape, draft retention and one creation request. Diff check passed. Physical checks remain deferred.

## Phase 155 results

Inset Sessions focus outlines within clipped containers. Build, 14 units, 5 browser tests including computed styles and responsive drawer navigation and diff check passed.

## Phase 154 results

Recover lost focus on the Sessions landmark when a row disappears. Enter causes no new creation and Tab resumes navigation. Build, 14 units, 4 browser tests including deletion recovery and diff check passed.

## Phase 153 results

Reveal the focused session after a long list reorders. Reproduced an offscreen focused row before the fix. Build, 14 units, 4 browser tests and diff check passed.

## Phase 152 results

Keep session focus and current selection tied to row identity. Independent review identified blur on DOM moves. Build, 14 units, 5 browser tests and diff check passed.

## Phase 151 results

Keep confirmed creations available during capped checks. Warnings survive until a complete read. Build, 14 units, 5 browser tests and diff check passed.

## Phase 150 results

Allow review of recent sessions when a full page omits the open row. Short reads still fail safely. Build, 14 units, 3 browser tests and diff check passed.

## Phase 149 results

Keep the open row when server pagination omits it. Recovered build, 14 unit and 3 browser passes including server and client truncation. Diff check passed.

## Phase 148 results

Done in a84d816. Both local fallback insertion and list application preserve an active tail row within 200 entries. Build, 14 unit and three capped-list and supersession tests passed. Diff check passed.

## Phase 147 results

Done in 2ca248e. The baseline lost a confirmed creation during a competing message refresh. Receipt tracking now starts before refresh and complete reads deduplicate the saved row. Build, 14 units, six creation and recovery tests and one full-list deletion test passed. Diff check passed.

## Phase 146 results

Done in 8621f55. An incomplete check now preserves the confirmed row and reports a missing session. Applied lists retain unlisted rows until confirmed, deleted or unpaired. Build and 14 unit tests passed. Seven creation and recovery checks passed. Final build with four targeted browser checks covered partial lists and ordinary deletion. Diff check passed.

## Phase 145 results

Done in 5823341. A populated check now resolves list errors by source without hiding configuration, detail or delivery errors. Build, 14 unit and eight recovery browser cases passed. Diff check passed.

## Phase 144 results

Done in 2802660. Both activation orders block competing keyboard and pointer actions. Pairing reset clears ownership. Successful reconnect clears a stale check result. Build, 14 units and six browser tests passed. Extended tests passed after waiting for pairing UI before invoking the fixture. Diff check passed.

## Phase 143 results

Done in 4dc216e. A successful populated check removes obsolete empty guidance without navigating or hiding the delivery warning. Build, 14 unit and four browser cases passed. Diff check passed.

## Phase 142 results

Done in bb8410c. Reconnect is disabled and guarded during a pending manual creation. Recovery afterwards retains the draft. Build, 14 units and four creation browser cases passed. Diff check passed.

## Phase 141 results

Done in 59c2ff7. Empty reconnect retains a focused read action. A later valid list opens with no second POST. Explicit new creation still works. Build, 14 unit and six keyboard and reconnect cases passed. Diff check passed.

## Phase 140 results

Done in e4da2c7. A pairing-scoped attempt flag prevents automatic replay even when delivery uncertainty was dismissed. Explicit creation remains possible. Build and 14 unit tests passed. One startup locator failure in the first browser batch, all six passed unchanged on rerun. Diff check passed.

## Phase 139 results

Done in 4d82f8d. Repeated detail failures retain the saved session ID. The baseline chose the wrong row. Explicit selection and pairing reset supersede recovery. Build, 14 unit and six browser cases passed. Diff check passed.

## Phase 138 results

Done in 173cfa2. Reconnect opens the verified fallback ID even when last in the list. Tests also preserve newer navigation and reject empty lists. Build, 14 unit and four browser cases passed. Diff check passed.

## Phase 137 results

Done in 3db2892. Partial reconnect lists missing the confirmed ID preserve its fallback row until a valid retry. Build, 14 unit and six browser cases passed. Diff check passed.

## Phase 136 results

Done in ce9ca34. A delayed reconnect configuration cannot overwrite a newer saved preference. Mocked visual edit remained visible. Build, 14 unit and ten preference and reconnect browser tests passed. Diff check passed.

## Phase 135 results

Done in d23fe1b. Configuration failures survive manual selection in both response orders. Retrying retains active drafts. Fixed a keyboard regression by retaining the reconnect action until selection settles. Build, 14 unit and seven browser tests passed. Diff check passed.

## Phase 134 results

Done in 730b873. Held list success and failure now preserve the chosen row and draft. Both cases failed before the fix. Build, 14 units and three reconnect cases passed after refinement. Earlier ten-case startup batch passed. Diff check passed.

## Phase 133 results

Done in 4bdd562. Reproduced missing stale-list warning before fix. Reconnect now retains known rows and a later valid read opens the saved session with one total creation.

## Phase 132 results

Done in 8d58f4f. Keyboard reconnect recovers stalled startup details. Saved message snapshot recovery preserves the next draft with one POST. Stream reads retain separate ownership.

## Phase 131 results

Done in 567617b. A stalled list cannot trigger automatic creation. A confirmed new session stays reachable after timeout and retries only its list read.

## Phase 130 results

Done in a3bdbb0. Both catalog deadlines stop startup before session reads. Explicit keyboard reconnect recovered without writes.

## Phase 129 results

Done in 3ef4bdf. Startup configuration now has a 15-second deadline and aborts on pairing expiry. Verified keyboard recovery without a write and cancellation via a simulated expiry event.

## Phase 128 results

Done in 6c3b895. Stalled reconciliation reads abort after 15 seconds. Controlled browser time verified recovery after abort without another write.

## Phase 127 results

Done in d9c3df0. Retry focus returns to Settings when appropriate and stays on Activity after navigation.

## Phase 126 results

Done in 84acb6d. Verified conflicts warn after immediate and retried reads. An explicit correction clears the warning without automatic replay.

## Phase 125 results

Done in 7a31a52. Lost or partial disable receipts trigger a read before editing. Failed verification supports retry and preserves independent alerts.

## Phase 124 results

Done in fb1ea6c. Verification status and keyboard guard prevent duplicate submissions after a confirmed disable. Failed reads restore disable availability.

## Phase 123 results

Done in 409c5c0. Offline and invalid verification results can now be rechecked without reloading. Double activation made one GET with no repeat writes.

## Phase 122 results

Done in 8a852cc. Both completion orders now reconcile from a fresh read. Pairing expiration clears request ownership. Mocks isolated all writes.

## Phase 121 results

Done in c78da6e. Empty checks describe the observed result. Populated lists retain review guidance. Both leave delivery uncertainty visible.

## Phase 120 results

Done in 67792b3. Keyboard reconnect transfers focus to saved session recovery only when the user stayed on the retry button.

## Phase 119 results

Done in ee007ee. Startup creation failures now offer read-only verification even after reconnect. Empty checks never posted again in both paths.

## Phase 118 results

Done in 144d185. Guarded both keyboard activation and check entry during creation. Failed refresh retains its saved row.

## Phase 117 results

Done in 568add3. Dismissed checks no longer clear another creation warning. Regression reproduced before fix.

## Phase 116 results

Done in 3567084. Manual creation errors offer a guarded Check saved sessions GET. The result never treats new rows as proof of a write.

## Phase 115 results

Done in 51a0e98. Manual creation now waits through startup reads and selection. Automatic creation and post-startup actions remain available.

## Phase 114 results

Done in 19f2776. Regression verifies a held GET ignores repeated activation, dismissal survives late rejection, and the unrelated uncertain write and current draft remain visible.

## Phase 113 results

Done in 7206434. Confirmed creation refresh errors offer guarded GET-only recovery and no longer replace uncertain write warnings. Verified list membership retires the notice.

## Phase 112 results

Done in e5fed7c. Empty post-message lists now use the existing read-only recovery. Genuine empty lists still work for deletion and startup.

## Phase 111 results

Done in 10713ef. Creation refresh checks the new ID before replacing rows. Missing entries use the confirmed-row fallback without another POST.

## Phase 110 results

Done in 0206b7c. Expiry clears displayed workspace data and obsolete catalog indicators. Text is restored only after selection.

## Phase 109 results

Done in c435a57. Expired preview URLs are released before re-pair. Same-name attachments remain isolated across delayed receipts.

## Phase 108 results

Done in cf00450. A delayed receipt removes only submitted preview objects. Rejection retains both and navigation revokes remaining URLs. Independent review suggested same-name coverage.

## Phase 107 results

Done in 599387c. Text confirmation clears only the draft matching the submitted message. Newer text remains editable.

## Phase 106 results

Done in a616dcd. Explicit instructions retain precedence and ordinary sends use the latest draft text, including empty input.

## Phase 105 results

Done in 2ca204b. The composer submits the current attachments, excluding a removed preview even before render.

## Phase 104 results

Done in 670b39c. Stop and delete check pending acquisition before writing. Confirmation and expiry checks remain in place.

## Phase 103 results

Done in 62c3d89. Message send and retry share a synchronous per-session guard. Expiry clears pending state and explicit retry remains available.

## Phase 102 results

Done in 9229678. A synchronous attachment snapshot now keeps additions, removal and clearing consistent across events.

## Phase 101 results

Done in e856f6b. Catalog recovery moves focus to the model selector after keyboard success. Pending buttons share native disabled styling.

## Phase 100 results

Done in 32665fd. Pending recovery stays focusable with synchronous duplicate guard. Keyboard list recovery targets the composer or Sessions when empty.

## Phase 99 results

Done in fa5f21b. Reconnect stays focusable and guards repeated activation. Success returns keyboard focus to the composer only when the user did not move elsewhere.

## Phase 98 results

Done in c9681f0. Keyboard dismissal of a Settings warning now returns focus to its available opener and the dismiss control has a specific accessible name.

## Phase 97 results

Done in c82dd45. Startup checks preference field types and offers reconnect after null or partial data. Server retains control of limits.

## Phase 96 results

Done in c751743. Expiry clears old preferences. Settings stays disabled during startup until preferences load.

## Phase 95 results

Done in cd4cf4e. A malformed success keeps the draft open and warns about uncertain delivery. Reordered matching keys are accepted.

## Phase 94 results

Done in b89a2d8. App owns pending state and guards completion by identity. Escape keeps focus, retries remain available after failure and old responses cannot close a new dialog.

## Phase 93 results

Done in e99a7a9. The pending Save and fields now disable until completion. Tab and Shift+Tab stay on Close. A failed request preserved edits for one explicit retry and successful save restored focus.

## Phase 92 results

Done in d075c15. Duplicate names left RUN enabled before the fix. Catalog rejection now blocks image posting and preserves the draft and preview through recovery with distinct case-sensitive names.

## Phase 91 results

Done in b27a7e9. Settings offers the empty choice and verified fallback only. No preferences were saved. Selected model and image submission regressions passed.

## Phase 90 results

Done in 994d463. The baseline attempted an intercepted upload for string false. Both false cases now retain the draft and preview without posting. Verified true issues one intercepted POST.

## Phase 89 results

Done in 3167bca. Invalid release data no longer breaks Settings. Mixed notices retain only nonblank strings. Valid release labels and protocol warnings passed.

## Phase 88 results

Done in a6292dc. All three malformed response cases now offer retry without catalog reads or message writes until a valid check. Offline diagnostics and old protocol warning pass.

## Phase 87 results

Done in 525f3e4. Before the fix both offline and malformed catalog states issued one intercepted POST on Enter despite disabled RUN. Both now issue zero until explicit submission after recovery.

## Phase 86 results

Done in 7e5db9c. Non-arrays, null entries and blank names now enter recoverable unknown availability. The saved model and draft survived retry with no model writes or browser errors.

## Phase 85 results

Done in 09858d0. Slow startup now shows checking status before offering retry. A disposed startup no longer starts another session list read after catalog resolution.

## Phase 84 results

Done in 1657dae. Both slow manual catalog buttons ignored repeated activation. Protocol warnings appeared before the catalog settled and the draft stayed intact.

## Phase 83 results

Done in c166d43. Both stale catalog failures fixed. Newer manual or re-pair recovery retains the installed model and draft. Automatic refresh skips pending work.

## Phase 82 results

Done in 4a7adcd. Both post-deletion recovery paths now ignore repeated activation while pending. A second failure allows retry with three reads, one original deletion and zero creation requests.

## Phase 81 results

Done in f2ea566. Each manual recovery now disables only its own button during a slow read. Both delayed failures unlocked for retry with draft focus intact, three total reads and one write.

## Phase 80 results

Done in f7f4c83. Keyboard activation restores draft focus for detail and list recovery. Both paths completed with two reads and one original write.

## Phase 79 results

Done in 7f34e12. Late retry success and rejection leave the newer send locked. Only the current rejection appears. Each request executed once.

## Phase 78 results

Done in f1fc182. Both disabled Stop baselines now pass. No extra cancellation or detail read after stale settlement.

## Phase 77 results

Done in 9eef9b6. Both disabled composer baselines fixed. Late deletion settlement no longer removes a new draft or reports errors after re-pairing.

## Phase 76 results

Done in ceddf06. Both disabled composer baselines now pass. Expired submissions cannot erase a later edit or unlock a newer request. Retry and background reads also guard their pairing.

## Phase 75 results

Done in 089d3e3. Both disabled selector baselines now pass. Pairing expiry clears pending models and late settlements cannot modify newer state.

## Phase 74 results

Done in 7650004. A late rejection did not close the newer drawer. Its warning remained available after closing, with draft intact and one creation request.

## Phase 73 results

Done in 8884a2b. Keyboard dismissal restores editing. Pointer dismissal does not focus the input. The initial text comparison varied with drawer visibility, so the test checks the original active row directly.

## Phase 72 results

Done in 0186a34. Delayed success and rejection after a 401 retained the pairing notice with one POST and no list refresh.

## Phase 71 results

Done in 9e3508a. Creation and message warnings dismiss independently. A request identity guard invalidates late creation callbacks at pairing expiry. The baseline erased uncertainty on rejection.

## Phase 70 results

Done in 8d45f3c. Mobile alert center now reachable with one creation request. A transient route already handled error in the reporting fixture during delayed selection did not recur in the expanded rerun.

## Phase 69 results

Done in 60eaec3. The drawer covered the alert center. Current selection errors now close it. Browser tests retried on a free port after a bind conflict.

## Phase 68 results

Done in b129639. Keyboard dismissal restores Model focus. Pointer dismissal leaves it alone. Draft and write counts verified.

## Phase 67 results

Done in d8ce44b. Session and list retries preserve draft focus and issue one submission each.

## Phase 66 results

Done in c5eac2d. Two baseline focus failures now pass with drafts intact and one submission each.

## Phase 65 results

Done in d874b6a. Both baseline failures fixed. Typing retains focus.

## Phase 64 results

Done in 251e6c7. The recovered baseline lacked cancellation. Cancel export aborts the browser read, restores focus and allows retry without changing the draft.

## Phase 63 results

Done in 5e63f0d. Navigation previously left the browser fetch running. AbortController now cancels it on navigation, confirmed deletion, pairing expiry and unmount. Verified late responses and pairing priority.

## Phase 62 results

Done in e4c4146. Seven nullable or malformed fields previously returned success or inconsistent errors. Invalid headers, content and timestamps now return a generic 422 without disclosing content. Empty messages and timestamp zero remain valid.

## Phase 61 results

Done in 0b6e3cc. A held attachment decode blocked database access on baseline. The snapshot lock now covers only session and row capture. The cap is checked before decoding.

## Phase 60 results

Done in dc5c510. Held cleanup blocked the loop on baseline. A synchronous FastAPI worker now captures a consistent session and transcript before redaction and JSON encoding. A concurrent read and later write passed without altering the exported snapshot.

## Phase 59 results

Done in e4529db. Null HTTP error JSON previously caused a client exception. Structured or absent messages now fall back to HTTP status and normal strings and pairing behavior remain intact.

## Phase 58 results

Done in 99c2c6d. Six invalid attachment cases previously returned success or inconsistent errors. Export now rejects them with a content-free HTTP 422 and preserves stored records.

## Phase 57 results

Done in 96f2b08. Latest two messages previously omitted the newest tied row. Explicit insertion order and the new index fixed the regression. Both SQLite plans changed from full scans with temporary sorting to indexed session lookups.

## Phase 56 results

Done in 0200037. Unused malformed metadata previously produced HTTP 400. Export now reads only the required fields and orders equal timestamps by insertion. Batched synthetic fixture inserts in a transaction.

## Phase 55 results

Done in 85fe664. Pending exports disable repeat clicks and announce progress. Retry or navigation clears export errors without erasing uncertain message delivery.

## Phase 54 results

Done in 76a9df5. Invalid successful JSON could generate an unusable file. Validation rejects invalid structures and unexpected fields. Valid transcript and attachment references survived serialization.

## Phase 53 results

Done in c9f889f. Existing 10000-message cap now returns HTTP 422 above the limit instead of a silently incomplete transcript. Verified chronological endpoints, isolation and redaction.

## Phase 52 results

Done in 52a7266. Baseline leaked the URL on thrown click and applied late success and failure after navigation. Scheduled cleanup and navigation invalidation passed.

## Phase 51 results

Done in 5e083eb. Stale rows previously reopened confirmed deletions. The app filters removed IDs in memory until pairing expires or the app reloads. A stale-only result now offers read-only recovery without automatic creation.

## Phase 50 results

Done in d9cead2. Generic errors previously left the workspace without a recovery action. Repeated list failures now support read-only retry with both empty and populated results.

## Phase 49 results

Done in 9375384. Held deletion left the input editable. Pending deletion now locks only the affected composer and announces status. Rejection restores editing.

## Phase 48 results

Done in f57de7d. Held creation reproduced an enabled button. Pending creation now locks the button until refresh or rejection and preserves manual navigation.

## Phase 47 results

Done in e8e2abb. A negative receipt reproduced draft loss. Only boolean true confirms deletion. Four malformed receipt checks retained drafts and previews with one intercepted DELETE each.

## Phase 46 results

Done in 1fed892. Reproduced a null creation receipt. Invalid identifiers now preserve the original selection and draft without fetching invalid details or repeating the write.

## Phase 45 results

Done in f0473b0. Malformed responses previously triggered browser errors at startup and after a send. The latest read now requires unique nonblank IDs and an array. Recovery retains rows and drafts and never repeats the message.

## Phase 44 results

Done in 5782cba. Confirmed array contract in backend/blackbox/app.py and storage/db.py. Missing events or non-array messages now preserve selection and drafts until a valid read.

## Phase 43 results

Done in d5e5b10. Baseline wrong-id navigation failed. Selection, stream restore, background and message refresh now check identity. Both draft preservation and read-only recovery passed.

## Phase 42 results

Done in 0f80566. STOP now locks per session during cancellation. Failed reads recover without another cancellation. Fixed navigation fixture to tolerate existing rows.

## Phase 41 results

Done in 839bf78. Pending sends and retries lock only their own session. Inactive receipts preserve current recovery notices.

## Phase 40 results

Done in a99a7f5. Missing, blank and non-string retry run IDs now report uncertain delivery without assuming success. One intercepted POST per explicit click. Pairing expiry retains priority.

## Phase 39 results

Done in aa83370. Three baseline failures reproduced. Current-session errors remain visible, late failures stay isolated and both read recovery paths preserve drafts with one POST.

## Phase 38 results

Done in 92c4837. A failed same-session read retains the model warning. A successful read clears it without changing the draft or replaying PATCH.

## Phase 37 results

Done in e8fff84. Malformed, wrong-session and wrong-model confirmations are rejected. Explicit retry passed with one write per selection. Retry last message is disabled during a pending choice.

## Phase 36 results

Done in 1f1bf22. Held PATCH baseline allowed conflicting input and leaked errors after navigation. Pending choices now gate model changes and submissions only for that session. Draft editing, switching and retry passed.

## Phase 35 results

Done in 56ba8cc. Empty images are rejected before creating preview URLs. Mixed paste remains atomic and valid picker or drop siblings are retained. Busy drops now explain when to retry.

## Phase 34 results

Done in d2f011b. The baseline let mixed clipboard events take the native text-only path during a run. Image pastes now cancel visibly and valid text remains native. Retry and session switch passed.

## Phase 33 results

Done in 2c86291. Oversized text-only paste previously bypassed validation. The guard now runs before the image branch. Selection and draft survive and exact-limit normalized text stays native.

## Phase 32 results

Done in d5437b5. A null second clipboard image previously replaced selected text. Preview allocation failure leaked a URL. Both now leave the draft and existing previews intact, with successful retry.

## Phase 31 results

Done in 873adf2. Simulated keyboards previously hid 354px portrait and 144px landscape. Latest reply remains visible while older reading position, draft, focus and session isolation passed.

## Phase 30 results

Done in 3c11c5c. Three isolated rotation and swipe repetitions passed after preserving session-scoped scroll fraction on width changes and waiting for swipe scrollend before drawer taps. The no-gesture case previously lost 778px. Both tests require round-trip error within 2px.

## Phase 29 results

Done in 310c896. Touch cards show full output. Desktop expansion appears only when needed, with keyboard focus, state and target linkage. Widening removes redundant actions.

## Phase 28 results

Done in 32da4bb. Missing and denied clipboard actions show safe local feedback. Successful retry copied the same JSON. Late results did not follow changed evidence or sessions.

## Phase 27 results

Done in 1094078. Long text wrapped in two columns. A 24-column table verified keyboard scrolling without page overflow at 390px and a short table added no tab stop.

## Phase 26 results

Done in fcb799c. Descriptions distinguish two same-language blocks. Enter and Space preserved focus and copied exactly the selected code.

## Phase 25 results

Done in 2adb5a3. Five typed characters produced five additional parses before and zero after. Changed content rendered and remained sanitized.

## Phase 24 results

Done in a6f7527. Blank copy controls are omitted. Denial, recovery, exact text and delayed rejection passed against a stub clipboard.

## Phase 23 results

Done in 10d23e8. Navigation cancels both initial and retry downloads. Active pairing expiry and image recovery passed.

## Phase 22 results

Done in 2b3acc5 and 168df3b. Decode errors expose a manual retry. Tests verified URL disposal, delayed image isolation, pairing expiry and independently labeled retries for multiple images. The original single-image labels remain unchanged.

## Phase 21 results

Done in 5b26199. Duplicate file previews and Remove controls include their position and total. Removing a leading file renumbers the remaining items. Unique filenames retain the shorter label. URL identity, pending controls, focus and touch removal passed.

## Phase 20 results

Done in 9c51a47. The textarea extended past the 480px window to 578.7px. The warning and preview area now scrolls for desktop and touch pointers. Desktop resizing retained text, caret and URLs. Keyboard traversal exposed all four Remove controls without sending a message.

## Phase 19 results

Done in 2a452de, 29e6e6d and 9e33b40. Simulated touch rotations retained previews, caret and draft. A 190px keyboard viewport allowed read recovery and delivery warning dismissal without repeating the POST. Physical Safari is still deferred.

## Phase 18 results

Done in f10d68c and 1bf874e. Background session and list failures preserve delivery warnings. GET-only recovery leaves one saved message and retains the next draft. Delayed detail failures after navigation and same-session reselection were ignored. Pairing expiry retained priority.

## Phase 17 results

Done in d900312 and 91e9778. The client requires a run ID before clearing a submitted draft. Invalid receipts preserve text and images. Confirmed writes with a failed detail or list read now offer Refresh session. Recovery reads preserve the next draft and never repeat the POST. A delayed error after navigation and pairing expiry passed.

## Phase 16 results

Done in d7edb8a and 4d39b58. Keyboard removal and dismissal return to the existing insertion point. Space on the second of two equally named previews revoked only its URL. Pointer removal and dismissal did not focus the textarea. No message was sent.

## Phase 15 results

Done in 6ec4b1c. Mixed paste validates the entire batch before replacing selected text. Rejections preserve the draft, selection and preview URLs. Normalizing line endings allows exact-fit text. The caret and following keystroke stay after inserted Unicode text. File-only picker and drop behavior remain unchanged.

## Phase 14 results

Done in 5520210 and 4a90cb1. Oversized clipboard text leaves the draft intact. Rejected files across paste, drop and picker created no preview URLs. Corrections clear relevant input warnings and preserve uncertainty about prior writes. No automatic retry occurred.

## Phase 13 results

Done in 4d56ddf. All three attachment issues reproduced. Same-session refresh now retains the pending preview without sending. Actual navigation clears it. Attach and drop require an idle selected session, and in-flight submissions lock Remove until the response. A mocked rejection preserved the editable draft. Pairing expiration invalidates previous selection identity.

## Phase 12 results

Done in 48e1625 and b5939ac. Pairing expiration takes precedence. Confirmed creation with a failed opening now explains how to retry. Selection errors clear on successful navigation while uncertain delivery warnings persist. Tests cover separate drafts, no image transfer and no repeated writes.

## Phase 11 results

Done in b56e747. Before the repair, a failed refresh left the saved session off the sidebar. The fallback in frontend/src/app.tsx deduplicates the confirmed row, caps the list at 200 and warns about the refresh. Three tests in tests/e2e/session-creation.spec.ts passed, including uncertain delivery and a later manual choice with two drafts preserved.

## Phase 10 results

Done in 1567f97 and 0622895. Selection tests preserved the latest row, draft and activity for delayed success and failure. Stale sidebar reads previously hid a new session or restored a deleted row. A delayed create also navigated over an explicit selection. The dashboard now discards obsolete list responses and selects a created session only while its request owns navigation.

## Phase 9 results

Done in 80d75c7. A confirmed DELETE followed by a failed list refresh left the deleted draft visible. frontend/src/app.tsx now clears confirmed deletions before refreshing and respects pending or completed selection of another session. tests/e2e/session-deletion.spec.ts covers rejected deletion, draft and activity cleanup, URL revocation, delayed response, and both empty and nonempty list fallbacks with mocked deletes. No user data deleted.

## Phase 8 results

Done in 07620e1. A stable ID and aria-controls in frontend/src/app.tsx and workspace-panels.tsx restore the remounted review opener. The pending review test passed after a baseline failure. Chromium also passed both docking cases with drafts, unrelated focus and adjusted widths preserved, and Settings over Activity dismissed one layer per Escape. Settings is disabled during review, so pending approval was checked separately without granting it.

## Phase 6 backlog

Goal — make common workspace interactions reliable across keyboard, touch and interrupted sessions.

1. Done in 4c6f9dd. Three focus cases failed before the fix. All 13 Playwright panel and mobile-scroll tests passed after it, including Escape, Close, draft retention and pending approval. Frontend build and 14 unit tests passed.
2. Done in fbf3819. Three tests passed with `python -m pytest -q tests/integration/test_workspace_history.py`. Index commands distinguish punctuation, Unicode and repeated spaces, recover the correct session receipt, disclaim freshness and issue no new tool calls.
3. Done in b52ff85 and 18bd323. The --compare-path probe produced three correct plans. Warm input processing was 0.466 s repeated and 1.994 s changed. Shared prefixes, order and overlapping test load preclude broad performance claims.
4. Reviewed benchmark and receipt lookup evidence and started Phase 7.

## Phase 7 backlog — Reliable receipt recovery

Goal — make every command listed by /history resolve to its displayed session receipt even after interruptions or damaged records, without reading files or replaying actions.

1. Done in be3f08a. Reproduced index and exact lookup divergence behind 8 and 39 malformed records. Both now use a 40-candidate limit. Equal-time ordering and the outside boundary passed.
2. Done in be3f08a. Reproduced ambiguous commands. Excluded paths that change on trimming or sanitization and those with line breaks. Existing Unicode and repeated-space checks passed.
3. Done in be3f08a. Reopened database preserved the correct receipt and session isolation. Retention removed it. README updated.

## Deferred decisions and evidence

- Physical iPhone Safari acceptance for candidate 557b793 requires real device observations. Follow docs/phase5-release-review.md when evidence is available. Emulation cannot close this item.
- Release sign-off for 557b793 remains with the user. Seven earlier planning failures remain unresolved. Keep the release on hold and leave offensive work outside scope. No merge or deployment is authorized.

## Recovery

Last verified code a84d816. Build, 14 unit and three capped-list and supersession tests passed.

Last verified code 2ca248e. Build, 14 units, six creation and recovery tests and one full-list deletion test passed.

Last verified code 8621f55. Build and 14 unit tests passed. Seven creation and recovery checks passed. Final build with four targeted browser checks covered partial lists and ordinary deletion.

Last verified code 5823341. Build, 14 unit and eight recovery browser cases passed.

Last verified code 2802660. Build, 14 units and six browser tests passed. Extended tests passed after waiting for pairing UI before invoking the fixture.

Last verified code 4dc216e. Build, 14 unit and four browser cases passed.

Last verified code bb8410c. Build, 14 units and four creation browser cases passed.

Last verified code 59c2ff7. Build, 14 unit and six keyboard and reconnect cases passed.

Last verified code e4da2c7. Build and 14 unit tests passed. One startup locator failure in the first browser batch, all six passed unchanged on rerun.

Last verified code 4d82f8d. Build, 14 unit and six browser cases passed.

Last verified code 173cfa2. Build, 14 unit and four browser cases passed.

Last verified code 3db2892. Build, 14 unit and six browser cases passed.

Last verified code ce9ca34. Build, 14 unit and ten preference and reconnect browser tests passed.

Last verified code d23fe1b. Build, 14 unit and seven browser tests passed.

Last verified code 730b873. Build, 14 units and three reconnect cases passed after refinement. Earlier ten-case startup batch passed.

Last verified code 4bdd562. Build, 14 unit and 11 startup and message recovery browser tests passed. git diff --cached --check passed.

Last verified code 8d58f4f. Build, 14 unit and 13 startup, message and draft browser tests passed. git diff --cached --check passed.

Last verified code 567617b. Build, 14 unit and 12 session browser tests passed. git diff --cached --check passed.

Last verified code a3bdbb0. Build, 14 unit and seven targeted browser tests passed. git diff --cached --check passed.

Last verified code 3ef4bdf. Build, 14 unit, 21 combined browser cases and a separate two-case startup batch passed. git diff --cached --check passed.

Last verified code 6c3b895. Build, 14 unit and two focused offline and stalled read browser tests passed. git diff --cached --check passed.

Last verified code d9c3df0. Build, 14 unit tests and four focused browser cases passed. git diff --cached --check passed.

Last verified code 84acb6d. Build, 14 unit tests and all 19 preference and Settings transport browser tests passed. git diff --cached --check passed.

Last verified code 7a31a52. Build, 14 unit and eight browser preference tests passed. git diff --cached --check passed.

Last verified code fb1ea6c. Build, 14 unit and five preference browser tests passed. git diff --cached --check passed.

Last verified code 409c5c0. Build, 14 unit and five preference browser tests passed. git diff --cached --check passed.

Last verified code 8a852cc. Build, 14 unit tests and five preference browser cases passed. Earlier seven-case batch included re-pairing and pending saves. git diff --cached --check passed.

Last verified code c78da6e. Build, 14 unit tests and four browser tests covering lost responses passed. git diff --cached --check passed.

Last verified code 67792b3. Build, 14 unit and five keyboard and startup browser tests passed. git diff --cached --check passed.

Last verified code ee007ee. Build, 14 unit tests and 14 browser tests covering startup and recovery passed. git diff --cached --check passed.

Last verified code 144d185. Build, 14 unit and 20 session creation browser tests passed. git diff --cached --check passed.

Last verified code 568add3. Frontend build, 14 unit tests and six session creation browser tests passed. git diff --cached --check passed.

Last verified code 3567084. Missing action reproduced. npm run build, npm test (14) and creation response loss, uncertainty and invalid receipts (8) passed. git diff --cached --check passed.

Last verified code 51a0e98. npm run build, npm test (14) and Playwright deferred startup, pending creation and reconnect checks (4) passed. git diff --cached --check passed.

Last verified code 19f2776. Playwright creation retry and list recovery (3) passed against the previously verified build. No production changes. git diff --cached --check passed.

Last verified code 7206434. npm run build, npm test (14) and Playwright creation, navigation, uncertainty and expiry (8) passed. git diff --cached --check passed.

Last verified code e5fed7c. Baseline empty response lacked recovery. npm run build, npm test (14) and Playwright confirmed message lists, navigation, creation and deletion recovery (8) passed. git diff --cached --check passed.

Last verified code 10713ef. Baseline stale response lacked recovery. npm run build, npm test (14) and Playwright creation refresh, navigation, expiry and unavailable details (5) passed. git diff --cached --check passed.

Last verified code 0206b7c. Reproduced editable stale draft during configuration load. npm run build, npm test (14), expired message, deletion, preview, Settings and held re-pair checks (7) passed. git diff --cached --check passed.

Last verified code c435a57. Browser blob fetch was unavailable so tested image decoding directly. Baseline remained readable at expiry. npm run build, npm test (14), Playwright expiry, same-name receipts and duplicate names (5) passed. git diff --cached --check passed.

Last verified code cf00450. Reproduced loss before fix. npm run build, npm test (14) and session-images delayed receipts, active row, consecutive drops, immediate removal and unconfirmed receipts (8) passed. git diff --cached --check passed.

Last verified code 599387c. npm run build, npm test (14) and Playwright confirmed submission, refresh failures and pending session isolation (4) passed. git diff --cached --check passed.

Last verified code a616dcd. npm run build, npm test (14) and Playwright immediate text edit, preview removal, duplicate submission and pending session isolation (4) passed. git diff --cached --check passed.

Last verified code 2ca204b. Baseline fixture included both files. npm run build, npm test (14) and Playwright immediate removal, consecutive drops and unconfirmed receipts (5) passed. git diff --cached --check passed.

Last verified code 670b39c. npm run build, npm test (14) and Playwright synthetic stop, pending deletion, late response and expired deletion (5) passed. git diff --cached --check passed.

Last verified code 62c3d89. Reproduced two mocked writes before fix. npm run build, npm test (14) and Playwright overlapping submit, pending sends, confirmed refresh and expired retry (6) passed. git diff --cached --check passed.

Last verified code 9229678. Reproduced five previews instead of four. npm run build, npm test (14) and session-images consecutive drops, invalid input, rollback, mixed paste and keyboard checks (6) passed. git diff --cached --check passed.

Last verified code e856f6b. npm run build, npm test (14) and both manual catalog recovery browser tests passed. git diff --cached --check passed.

Last verified code 32665fd. Baseline lost focus. npm run build, npm test (14), Playwright deletion recovery and synthetic retry reads (4) passed. git diff --cached --check passed.

Last verified code fa5f21b. Baseline focus loss reproduced. Fixed handler name collision flagged by build and independent review. npm run build, npm test (14), Playwright mobile-reconnection startup and keyboard retry (4) passed. git diff --cached --check passed.

Last verified code c9681f0. npm run build, npm test (14) and Playwright pending save and dismissed failure (2) passed. git diff --cached --check passed.

Last verified code c82dd45. npm run build, npm test (14), Playwright malformed preferences, startup outage, receipt and fresh pairing (4) passed. git diff --cached --check passed.

Last verified code c751743. Reproduced enabled Settings during held configuration request. npm run build, npm test (14), Playwright fresh preferences, reconnect, expiry and receipt (4) passed. git diff --cached --check passed.

Last verified code cd4cf4e. Null receipt reproduced before fix. npm run build, npm test (14) and Playwright settings-transport (8) passed. git diff --cached --check passed.

Last verified code b89a2d8. Reproduced reopening before fix. npm run build, npm test (14), Playwright settings-transport pending and dismissed (4), strengthened expiry reopen check (1 rerun) passed. git diff --cached --check passed.

Last verified code e99a7a9. Changed frontend/src/components/Dialogs.tsx and tests/e2e/settings-transport.spec.ts. Build and 14 units passed. Three browser tests passed for pending settings save, restored missing model and vision fallback. git diff --cached --check passed.

Phase 93 at d075c15 left Save enabled while a simulated PATCH was held. Verify synchronous duplicate protection, editable retry after conflict and opener focus. No fixture writes forwarded.

Last verified code d075c15. Changed frontend/src/app.tsx and tests/e2e/model-selection.spec.ts. Frontend build, 14 unit tests and 8 browser tests passed for conflicting duplicate, invalid catalog, vision fallback and image submission. git diff --cached --check passed.

Phase 92 baseline b27a7e9 left RUN enabled with conflicting duplicate model names. Check exact case-sensitive uniqueness before publishing the catalog. Synthetic image and recovery tests pending.

Last verified code b27a7e9. Changed frontend/src/components/Dialogs.tsx and tests/e2e/model-selection.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- model-selection -g "vision fallback offers|image submission requires verified" (4 passed). git diff --cached --check passed.

Last verified code 994d463. Changed frontend/src/app.tsx, frontend/src/components/Dialogs.tsx and tests/e2e/model-selection.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- model-selection -g "image submission requires verified|restored session recovers" (4 passed). git diff --cached --check passed.

Phase 90 at 3167bca confirmed one intercepted image POST for a string false capability. Require literal true in composer and capability labels. Run synthetic string, boolean false and true cases without forwarding uploads.

Last verified code 3167bca. Changed frontend/src/app.tsx and tests/e2e/model-selection.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- model-selection chat-tool-loop -g "preflight metadata renders|old backend conversation protocol|restored missing model" (5 passed). git diff --cached --check passed.

Phase 89 at a6292dc failed invalid and mixed metadata tests. Valid notices passed. Filter dependency strings and validate release primitives before rendering. Settings and protocol regressions pending.

Last verified code a6292dc. Changed frontend/src/app.tsx and tests/e2e/model-selection.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- model-selection chat-tool-loop -g "invalid preflight recovers|Ollama unavailable|old backend conversation protocol|startup waits" (6 passed). git diff --cached --check passed.

Phase 88 baseline 525f3e4 lacked Retry connection with a null preflight, missing Ollama or string flag. Require boolean true before catalog requests and show recoverable unknown status. Verification pending.

Last verified code 525f3e4. Changed frontend/src/app.tsx and tests/e2e/model-selection.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- model-selection chat-tool-loop -g "Enter respects disabled|pending model change|Ollama unavailable|restored session recovers" (6 passed). git diff --cached --check passed.

Last verified code 7e5db9c. Changed frontend/src/app.tsx and tests/e2e/model-selection.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- model-selection -g "invalid catalog recovers|manual catalog recovery|restored missing model|restored session recovers" (7 passed). git diff --cached --check passed.

Phase 86 at 09858d0 reproduced browser errors for non-array and null entries and no recovery for blank names. Validate catalog names before updating model state and verify offline retry without PATCH. Tests pending.

Last verified code 09858d0. Changed frontend/src/app.tsx and tests/e2e/model-selection.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- model-selection message-refresh -g "startup waits|restored session recovers|invalid session list at startup" (6 passed). git diff --cached --check passed.

Phase 85 at 1657dae offered connection retry as soon as prefs arrived. Verify checking status through held preflight, offline recovery and disposed startup guard. Browser batch pending.

Last verified code 1657dae. Changed frontend/src/app.tsx and tests/e2e/model-selection.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- model-selection -g "manual catalog recovery|restored session recovers|restored missing model" (4 passed). git diff --cached --check passed.

Last verified code c166d43. Changed frontend/src/app.tsx and tests/e2e/model-selection.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- model-selection -g "late automatic catalog|restored session recovers|saved model becomes|expired model request" (6 passed). git diff --cached --check passed.

Phase 83 baseline 4a7adcd reproduced obsolete empty catalog replacing a successful manual or re-pair recovery in both delayed tests. Guard preflight, models, errors and cleanup by request identity. Verification pending.

Last verified code 4a7adcd. Changed frontend/src/app.tsx and tests/e2e/session-deletion.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-deletion -g "deletion recovery refreshes|stale list|successful deletion" (6 passed). git diff --cached --check passed.

Last verified code f2ea566. Changed frontend/src/app.tsx and tests/e2e/chat-tool-loop.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- chat-tool-loop -g "synthetic retry recovers failed|synthetic stop|synthetic retry rejection" (6 passed). git diff --cached --check passed.

Phase 81 at f7f4c83 reproduced overlapping GETs for both detail and list. The third read cleared the warning while read two was held. Verify a session-keyed RecoveryButton with pending guard and failure unlock.

Last verified code f7f4c83. Changed frontend/src/app.tsx and tests/e2e/chat-tool-loop.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- chat-tool-loop -g "synthetic retry recovers failed" (2 passed). git diff --cached --check passed.

Last verified code 7f34e12. Changed tests/e2e/chat-tool-loop.spec.ts only. Frontend npm run test:e2e -- chat-tool-loop -g "expired retry|synthetic retry rejection" (4 passed) on verified f1fc182 build. git diff --cached --check passed.

Last verified code f1fc182. Changed frontend/src/app.tsx and tests/e2e/chat-tool-loop.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- chat-tool-loop -g "expired stop|synthetic stop" (4 passed). git diff --cached --check passed.

Last verified code 9eef9b6. Changed frontend/src/app.tsx and tests/e2e/session-deletion.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-deletion -g "expired deletion|pending deletion|late deletion response|successful deletion" (6 passed). git diff --cached --check passed.

Phase 77 baseline ceddf06 reproduced disabled editing for both delayed deletion outcomes. Use mocked DELETE and rePairFixture. Keep normal deletion cleanup and guard stale settlement including finally. Verification pending.

Last verified code ceddf06. Changed frontend/src/app.tsx and tests/e2e/message-refresh.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- message-refresh chat-tool-loop -g "expired submission|synthetic retry rejection|pending sends|inactive receipt|pairing expiry takes" (8 passed). git diff --cached --check passed.

Last verified code 089d3e3. Changed frontend/src/app.tsx and tests/e2e/{helpers,model-selection.spec}.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- model-selection (8 passed). git diff --cached --check passed.

Phase 75 baseline 73b1222 left Model disabled after re-pairing for both delayed success and rejection. Recreate with isolated helper and mocked pair response, guard PATCH settlement by pairing revision. Verification pending.

Last verified code 7650004. Changed tests/e2e/session-creation.spec.ts only. Frontend npm run test:e2e -- session-creation -g "mobile creation uncertainty|late creation rejection" (2 passed) against the verified 8884a2b build. git diff --cached --check passed.

Last verified code 8884a2b. Changed frontend/src/app.tsx and tests/e2e/message-refresh.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- message-refresh -g "mobile session failure|preserves the active draft|keyboard dismissal" (7 passed). git diff --cached --check passed.

Last verified code 0186a34. Changed tests/e2e/session-creation.spec.ts only. Frontend npm run test:e2e -- session-creation -g "late creation|pairing expiration|pending creation" (4 passed) against the verified 9e3508a build. git diff --cached --check passed.

Last verified code 9e3508a. Changed frontend/src/app.tsx and tests/e2e/session-creation.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-creation message-refresh -g "creation|keyboard dismissal" (14 passed). git diff --cached --check passed.

Phase 71 baseline 8d45f3c reproduced lost creation uncertainty after message rejection. Guard late creation responses by request identity and clear creation state on expiry. Build passed. Browser batch pending.

Last verified code 8d45f3c. Changed frontend/src/app.tsx and tests/e2e/session-creation.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-creation session-selection -g 'mobile creation uncertainty|delayed creation|loss of a creation|failed creation refresh|pairing expiration' (5 passed). git diff --cached --check passed.

Last verified code 60eaec3. Changed frontend/src/app.tsx and tests/e2e/message-refresh.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- message-refresh session-selection -g "mobile session failure|preserves the active draft|selection" (9 passed). git diff --cached --check passed.

Last verified code b129639. Changed frontend/src/app.tsx and tests/e2e/model-selection.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- model-selection (6 passed). git diff --cached --check passed.

Last verified code d8ce44b. Changed frontend/src/app.tsx and tests/e2e/message-refresh.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- message-refresh -g "confirmed message survives|inactive receipt|keyboard dismissal" (5 passed). git diff --cached --check passed.

Last verified code c5eac2d. Changed frontend/src/app.tsx and tests/e2e/message-refresh.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- message-refresh mobile-scroll -g "keyboard dismissal|mobile draft controls|confirmed message survives" (6 passed). git diff --cached --check passed.

Last verified code d874b6a. Changed frontend/src/app.tsx and tests/e2e/session-export.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-export -g "export completion focus|keyboard cancellation|pending export" (5 passed). git diff --cached --check passed.

Phase 65 baseline 251e6c7 lost focus on success and failure. Typing retained focus. Recreate synthetic completion cases if interrupted.

Last verified code 251e6c7. Changed frontend/src/app.tsx and tests/e2e/session-export.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-export -g "keyboard cancellation|pending export|late export|pairing expiry" (5 passed). git diff --cached --check passed.

Last verified code 5e63f0d. Changed frontend/src/api.ts, frontend/src/app.tsx and tests/e2e/session-export.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-export -g "late export|pairing expiry|pending export|fresh fixture|export errors" (6 passed). git diff --cached --check passed.

Last verified code e4c4146. Changed backend/blackbox/app.py and tests/integration/test_session_export.py. python -m pytest -q tests/unit/test_storage.py tests/integration/test_session_export.py (24 passed, 5 dependency warnings). Browser validation for malformed JSON and HTTP 422 previously passed on the same frontend. git diff --cached --check passed.

Last verified code 0b6e3cc. Changed backend/blackbox/app.py, backend/blackbox/storage/db.py, tests/unit/test_storage.py and tests/integration/test_session_export.py. python -m pytest -q tests/unit/test_storage.py tests/integration/test_session_export.py (16 passed, 5 dependency warnings). git diff --cached --check passed.

Last verified code dc5c510. Changed backend/blackbox/app.py, tests/integration/test_session_export.py and tests/e2e/session-export.spec.ts. Storage and export pytest (15 passed, 5 dependency warnings), frontend npm run build, npm test (14 passed), npm run test:e2e -- session-export -g "fresh fixture|oversized|preserves synthetic" (3 passed). git diff --cached --check passed.
Phase 60 baseline 51a23cf held the event loop until the cleaner timeout. In backend/blackbox/app.py use a synchronous FastAPI handler and JSONResponse. Capture session and messages together under the database lock. Test held cleanup and concurrent GET in tests/integration/test_session_export.py and a fresh paired fixture with intercepted click in tests/e2e/session-export.spec.ts. Storage and export tests passed 15 checks.

Last verified code e4529db. Changed frontend/src/api.ts and tests/e2e/session-export.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-export chat-tool-loop -g "malformed export error|oversized session export|synthetic retry pairing|pending export" (6 passed). git diff --cached --check passed.

Last verified code 99c2c6d. Changed backend/blackbox/app.py, backend/blackbox/storage/db.py, frontend/src/api.ts and tests/integration/test_session_export.py and tests/e2e/session-export.spec.ts. Storage and export pytest (14 passed, 5 dependency warnings), frontend npm run build, npm test (14 passed), npm run test:e2e -- session-export (15 passed). git diff --cached --check passed.

Last verified code 96f2b08. Changed backend/blackbox/storage/db.py and tests/unit/test_storage.py. python -m pytest -q tests/unit/test_storage.py tests/integration/test_session_export.py (8 passed, 5 dependency warnings). Temporary database EXPLAIN QUERY PLAN confirmed both indexed queries. git diff --cached --check passed.

Last verified code 0200037. Changed backend/blackbox/app.py, backend/blackbox/storage/db.py and tests/integration/test_session_export.py. python -m pytest -q tests/integration/test_session_export.py (4 passed, 5 dependency warnings). git diff --cached --check passed.

Last verified code 85fe664. Changed frontend/src/app.tsx and tests/e2e/session-export.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-export -g "pending export|export errors|late export|releases the URL" (6 passed). git diff --cached --check passed.

Last verified code 76a9df5. Changed frontend/src/api.ts, frontend/src/app.tsx and tests/e2e/session-export.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-export (12 passed). git diff --cached --check passed.

Last verified code c9f889f. Changed backend/blackbox/app.py, tests/integration/test_session_export.py and tests/e2e/session-export.spec.ts. python -m pytest -q tests/integration/test_session_export.py (2 passed with 5 dependency warnings), frontend npm run test:e2e -- session-export -g oversized (1 passed). git diff --cached --check passed.

Last verified code 52a7266. Changed frontend/src/app.tsx and tests/e2e/session-export.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-export (4 passed). git diff --cached --check passed.
Phase 52 baseline 5e083eb failed three synthetic export tests. Recreate tests/e2e/session-export.spec.ts with intercepted JSON, click and URL tracking. In frontend/src/app.tsx schedule revocation in finally and invalidate stale responses on navigation, deletion and pairing expiry.

Last verified code 5e083eb. Changed frontend/src/app.tsx and tests/e2e/session-deletion.spec.ts. Corrected an unintended local edit to message submission before final rebuild. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-deletion message-refresh -g "stale list|deletion recovery|successful deletion|late deletion|confirmed message survives" (8 passed), session-deletion -g "stale list" (2 passed). git diff --cached --check passed.

Last verified code d9cead2. Changed frontend/src/app.tsx and tests/e2e/session-deletion.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-deletion (12 passed). git diff --cached --check passed.

Last verified code 9375384. Changed frontend/src/app.tsx and tests/e2e/session-deletion.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-creation session-deletion (20 passed). git diff --cached --check passed.

Last verified code f57de7d. Changed frontend/src/app.tsx and tests/e2e/session-creation.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-creation session-deletion (19 passed). git diff --cached --check passed.

Last verified code e8e2abb. Changed frontend/src/api.ts, frontend/src/app.tsx and tests/e2e/session-deletion.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-deletion (9 passed). git diff --cached --check passed.

Last verified code 1fed892. Changed frontend/src/api.ts, frontend/src/app.tsx and tests/e2e/session-creation.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-creation session-deletion (14 passed). git diff --cached --check passed.

Last verified code f0473b0. Changed frontend/src/app.tsx and tests/e2e/message-refresh.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- message-refresh session-creation session-deletion (25 passed). git diff --cached --check passed.
Phase 45 baseline 5782cba produced uncaught errors on malformed list reads after send and at startup. In frontend/src/app.tsx validate arrays and unique nonblank row IDs inside the revision check. In tests/e2e/message-refresh.spec.ts check synthetic invalid session lists, read-only recovery and no automatic creation.

Last verified code 5782cba. Changed frontend/src/app.tsx and tests/e2e/message-refresh.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- message-refresh (10 passed). git diff --cached --check passed.

Last verified code d5e5b10. Changed frontend/src/app.tsx and tests/e2e/message-refresh.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- message-refresh chat-tool-loop -g "wrong session identity|confirmed message|synthetic stop|synthetic retry recovers" (8 passed), message-refresh -g "wrong session identity" (2 passed). git diff --cached --check passed.

Last verified code 0f80566. Changed frontend/src/app.tsx and tests/e2e/chat-tool-loop.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- chat-tool-loop message-refresh -g "synthetic stop|synthetic retry|pending sends|inactive receipt" (9 passed), chat-tool-loop -g "synthetic stop" (2 passed). git diff --cached --check passed.

Phase 42 baseline 839bf78 left STOP enabled during a held synthetic cancellation. Recreate local edits in frontend/src/app.tsx by sharing the pending-session hook, disabling STOP and replacing refreshCurrent with refreshBackground. In tests/e2e/chat-tool-loop.spec.ts hold the intercepted cancel, fail the next GET, refresh and verify one POST and an intact draft.

Last verified code 839bf78. Changed frontend/src/app.tsx and tests/e2e/{chat-tool-loop,message-refresh}.spec.ts. Recovered frontend npm run build, npm test (14 passed), npm run test:e2e -- message-refresh chat-tool-loop session-images -g "synthetic retry|confirmed message|delayed refresh failure|pending sends|inactive receipt|pending submission" (16 passed). git diff --cached --check passed.

Both synthetic held message and retry cases on a99a7f5 disabled an unrelated draft. Local frontend/src/app.tsx tracks pending session IDs and only clears read recovery for the active receipt. Tests in tests/e2e/chat-tool-loop.spec.ts and tests/e2e/message-refresh.spec.ts cover out-of-order completion, navigation and preserving the current recovery notice. Build and run units plus intercepted send and retry tests.

Last verified code a99a7f5. Changed frontend/src/api.ts, frontend/src/app.tsx and tests/e2e/chat-tool-loop.spec.ts. Baseline invalid receipt test failed. Frontend npm run build, npm test (14 passed), npm run test:e2e -- chat-tool-loop message-refresh session-images -g "synthetic retry|unconfirmed message receipt|confirmed message|delayed refresh failure" (13 passed) and git diff --cached --check passed.

Previous milestone aa83370. Changed frontend/src/app.tsx and tests/e2e/chat-tool-loop.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- chat-tool-loop -g "synthetic retry" (4 passed) and git diff --cached --check passed.

Previous milestone 92c4837. Changed frontend/src/app.tsx and tests/e2e/model-selection.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- model-selection -g "unconfirmed model|pending model" (3 passed), git diff --cached --check passed.

Previous milestone e8fff84. Changed frontend/src/app.tsx and tests/e2e/model-selection.spec.ts. Unconfirmed response test failed on 1f1bf22. Frontend npm run build, npm test (14 passed), npm run test:e2e -- model-selection (6 passed) and git diff --cached --check passed.

Previous milestone 1f1bf22. Changed frontend/src/app.tsx and tests/e2e/model-selection.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- model-selection settings-transport (8 passed), git diff --cached --check passed.

Previous milestone 56ba8cc. Changed frontend/src/app.tsx and tests/e2e/session-images.spec.ts. All four new scenarios failed on d2f011b. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-images paste-image (31 passed) and git diff --cached --check passed.

Previous milestone d2f011b. Changed frontend/src/app.tsx and tests/e2e/session-images.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-images paste-image -g "mixed paste|text-only paste|attachments wait|pending submission" (9 passed) and git diff --cached --check passed.

Previous milestone 2c86291. Changed frontend/src/app.tsx and tests/e2e/paste-image.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- paste-image session-images -g "text-only paste|mixed paste|clipboard image preview" (7 passed) and git diff --cached --check passed.

Previous milestone d5437b5. Changed frontend/src/app.tsx and tests/e2e/session-images.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-images paste-image -g "mixed paste|clipboard image preview|picker, paste" (7 passed) and git diff --cached --check passed.

Previous milestone 873adf2. Changed frontend/src/terminal-controls.tsx and tests/e2e/mobile-scroll.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- mobile-scroll workspace-panels (19 passed), git diff --cached --check passed. Physical Safari remains deferred.

Previous milestone 3c11c5c. Changed frontend/src/app.tsx, frontend/src/terminal-controls.tsx and tests/e2e/mobile-scroll.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- mobile-scroll -g "landscape swipes|rotation keeps" --repeat-each=3 (6 passed), workspace-panels (11 passed), git diff --cached --check passed.

Previous milestone 67ded03. Changed frontend/playwright.config.ts. Concurrent npm run test:e2e -- activity-copy -g 'evidence copy handles' on ports 8917 and 8918 passed once each. Verified independent directories and cleanup, git diff --check passed. Rotation investigation remains open.

Previous milestone 310c896. Changed frontend/src/components/Activity.tsx, frontend/src/styles/components.css and tests/e2e/activity-copy.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- activity-copy (5 passed in combined run), mobile-scroll (5 passed with isolated runtime), git diff --cached --check passed. Initial rotation offset failed once and passed targeted retry. Concurrent comparison had drawer and fixture failures. Isolated 32da4bb rotation passed twice. Physical Safari still deferred.

Previous milestone 32da4bb. Changed frontend/src/components/Activity.tsx, Messages.tsx, useClipboard.ts and tests/e2e/activity-copy.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- activity-copy message-copy (7 passed), then activity-copy including late feedback (2 passed), git diff --cached --check passed.

Previous milestone 1094078. Only tests/e2e/message-copy.spec.ts changed for this milestone. Frontend npm run test:e2e -- message-copy -g 'wide tables' passed once and git diff --check passed.

Previous milestone a88d543. Only tests/e2e/message-copy.spec.ts changed. Initial setup timed out on the hidden mobile sessions drawer. Opening the fixture before resizing corrected setup. Frontend npm run test:e2e -- message-copy -g 'wide code' passed (1), git diff --check passed. Physical Safari remains deferred.

Previous milestone fcb799c. Changed frontend/src/components/Messages.tsx and tests/e2e/message-copy.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- message-copy (4 passed), git diff --check passed.

Previous milestone 2adb5a3. Changed frontend/src/components/Messages.tsx and tests/e2e/message-copy.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- message-copy (3 passed) and git diff --check passed.

Previous milestone a6f7527. Changed frontend/src/components/Messages.tsx and tests/e2e/message-copy.spec.ts. Baseline showed an empty action and stale feedback. Frontend npm run build, npm test (14 passed), npm run test:e2e -- message-copy session-images -g 'blank actions|late copy|saved image' (7 passed) and git diff --cached --check passed.

Previous milestone 10d23e8. Frontend npm run build, npm test (14 passed) and npm run test:e2e -- session-images paste-image -g 'saved image|clipboard image preview' (6 passed), git diff --check passed. Both cancellation cases failed before adding per-effect abort signals in frontend/src/components/Messages.tsx and frontend/src/api.ts. Tests in tests/e2e/session-images.spec.ts.

Previous milestone 168df3b. Changed frontend/src/components/Messages.tsx and tests/e2e/session-images.spec.ts. A fixture counted the unrelated Copy button. Scoping the locator to retry controls corrected that assertion. Frontend build, npm test (14 passed), npm run test:e2e -- session-images paste-image -g 'saved image|clipboard image preview' (5 passed) and git diff --check passed.

Previous milestone 2b3acc5. Changed frontend/src/components/Messages.tsx and tests/e2e/session-images.spec.ts. The invalid 200 PNG previously had no retry. Frontend build, npm test (14 passed) and npm run test:e2e -- session-images paste-image -g 'unreadable saved image|clipboard image preview' passed both cases. Verified URL cleanup and two GETs without message replay.

Previous milestone 5b26199. Both duplicate name tests failed before the change to frontend/src/app.tsx and tests/e2e/session-images.spec.ts. Frontend build, npm test (14 passed), npm run test:e2e -- session-images mobile-scroll -g 'equally named|duplicate attachment names|pending submission|keyboard removal|mobile draft controls' (6 passed) and git diff --check passed.

Previous milestone 9c51a47. Changed frontend/src/styles/layout.css and tests/e2e/session-images.spec.ts. Frontend build, npm test (14 passed) and npm run test:e2e -- session-images mobile-scroll workspace-panels mobile-reconnection -g 'short desktop|mobile draft controls|keyboard resize and narrow|mobile warning recovery|keyboard removal' (6 passed). git diff --check passed.

Previous milestone 9e33b40. Changed tests/e2e/mobile-reconnection.spec.ts. In frontend npm run test:e2e -- mobile-scroll mobile-reconnection -g 'mobile warning recovery|mobile draft controls|focused multiline|background refresh failure' passed 7 cases. git diff --check passed.

Previous milestone 29e6e6d. tests/e2e/mobile-scroll.spec.ts rotated from both orientations and back, retaining all preview URLs, focus and caret. npm run test:e2e -- mobile-scroll -g 'mobile draft controls' passed both cases. git diff --check passed.

Previous milestone 2a452de. Changed frontend/src/app.tsx, frontend/src/styles/layout.css and tests/e2e/mobile-scroll.spec.ts. In frontend npm run build, npm test (14 passed) and npm run test:e2e -- mobile-scroll session-images -g 'mobile draft controls|focused multiline|picker, paste and drop|keyboard removal' (6 passed). git diff --check passed. These checks use simulated viewport sizes.

Previous milestone 1bf874e. In frontend, npm run test:e2e -- mobile-reconnection -g 'delayed completion read|background refresh failure|response loss after' passed all 6 in tests/e2e/mobile-reconnection.spec.ts. An initial shell reported nonzero after six passes. The standalone rerun confirmed success. git diff --check passed.

Previous milestone f10d68c. The held 503 previously erased the uncertain delivery alert. Changed frontend/src/app.tsx and tests/e2e/mobile-reconnection.spec.ts. Frontend npm run build, npm test (14 passed), npm run test:e2e -- mobile-reconnection message-refresh -g 'background refresh failure|response loss after|confirmed message|delayed refresh failure' (7 passed) and git diff --check passed.

Previous milestone 91e9778. frontend/src/app.tsx and tests/e2e/message-refresh.spec.ts. Detail and list failures reproduced as generic errors before the fix. Frontend build and npm test (14 passed). npm run test:e2e -- message-refresh mobile-reconnection paste-image -g 'confirmed message|delayed refresh failure|response loss after|clipboard image preview' passed all 6. Both recovery tests also passed with explicit successful list-response checks. git diff HEAD --check passed.

Previous milestone d900312. Three cases reproduced before the fix in frontend/src/api.ts, frontend/src/app.tsx and tests/e2e/session-images.spec.ts. Frontend npm run build, npm test (14 passed) and npm run test:e2e -- session-images paste-image mobile-reconnection -g 'unconfirmed message receipt|pending submission|clipboard image preview|response loss after' (6 passed). git diff --check passed.

Previous milestone 4d39b58. Added duplicate filename, URL disposal and pointer coverage in tests/e2e/session-images.spec.ts. In frontend npm run test:e2e -- session-images passed all 10 cases. git diff --check passed.

Previous milestone d7edb8a. Changed frontend/src/app.tsx and tests/e2e/session-images.spec.ts. Both focus assertions and the next typed edit failed before the fix. Frontend npm run build, npm test (14 passed), npm run test:e2e -- session-images -g 'keyboard removal|pending submission' (2 passed) and git diff --check passed.

Previous milestone 6ec4b1c. Frontend build and 14 unit tests passed. All 3 focused tests passed with npm run test:e2e -- session-images -g 'mixed paste'. The other 9 browser tests passed with npm run test:e2e -- session-images paste-image --grep-invert 'mixed paste', including draft isolation, image preview delivery, ordinary text, picker and drop corrections.

At 5a3b390 all three mixed paste regressions reproduced. The caret landed at 14 instead of 8. A valid PNG followed by a GIF replaced selected text and created a partial preview. An exact-fit CRLF replacement was rejected. Committed frontend/src/app.tsx and tests/e2e/session-images.spec.ts edits normalize line endings before measuring UTF-16 offsets, validate the file batch before any change, use setRangeText with end selection and call changeText with the resulting value.

Previous milestone 4a90cb1. Recovered frontend/src/app.tsx and tests/e2e/session-images.spec.ts with completed frontend npm run build, npm test (14 passed), npm run test:e2e -- session-images paste-image session-creation (15 passed) and clean git diff --check. Three warning regressions reproduced before the fix.

Previous milestone 5520210. In frontend, npm run build, npm test (14 passed) and npm run test:e2e -- session-images paste-image -g 'mixed paste|ordinary clipboard text|clipboard image preview' (3 passed) verified frontend/src/app.tsx and tests/e2e/session-images.spec.ts.

Previous milestone 4d56ddf. In frontend, npm run build and npm test (14 passed) verified frontend/src/app.tsx. npm run test:e2e -- session-images session-creation session-deletion paste-image chat-tool-loop -g 'session-images|session-creation|session-deletion|clipboard image preview|ordinary clipboard text|rejected stream credentials|outdated token at startup' passed 17 checks including the new tests/e2e/session-images.spec.ts.

Previous milestone b5939ac. Previously reproduced three recovery issues. In frontend, npm run build, npm test (14 passed) and npm run test:e2e -- session-creation session-selection session-deletion mobile-reconnection (19 passed) verified frontend/src/app.tsx, tests/e2e/session-creation.spec.ts and tests/e2e/session-selection.spec.ts. Use a private BLACKBOX_QA_REPORT and project interpreter for BLACKBOX_QA_PYTHON.

Previous milestone 48e1625. Three Playwright tests passed in frontend with npm run test:e2e -- session-creation chat-tool-loop -g 'pairing expiration during creation|rejected stream credentials|outdated token at startup'. No real credentials changed.

Previous milestone b56e747. In frontend, npm run build, npm test (14 passed) and npm run test:e2e -- session-creation session-selection session-deletion (13 passed) verified Phase 11.

Previous milestone 0622895. Three regressions failed before the fix. In frontend, npm run build, npm test (14 passed) and npm run test:e2e -- session-selection session-deletion chat-tool-loop -g 'selection|deletion|delayed send' (11 passed) verified frontend/src/app.tsx and tests/e2e/session-selection.spec.ts. Use a private BLACKBOX_QA_REPORT and BLACKBOX_QA_PYTHON set to the project interpreter.

Previous milestone 1567f97. In frontend, npm run test:e2e -- session-selection session-deletion passed 7 cases.

Previous milestone 80d75c7. Frontend npm run build and all 14 unit tests passed. Seven mobile-terminal tests passed. A combined run had one failure in a new preview assertion because a blob fetch failed even for a retained preview. The test now observes URL.revokeObjectURL directly. All five deletion cases passed with npm run test:e2e -- session-deletion. The delayed-send regression in chat-tool-loop passed separately.

Previous milestone 07620e1. In frontend, npm run build and npm test passed (14 unit tests). npm run test:e2e -- workspace-panels mobile-scroll passed 14 tests, and npm run test:e2e -- workspace-focus passed 3 tests. Use BLACKBOX_QA_PYTHON pointing at the project interpreter and a private temporary BLACKBOX_QA_REPORT. Physical Safari still unverified.

Previous milestone be3f08a. Three history regression cases failed before the fix. All 11 passed after with python -m pytest -q tests/unit/test_receipt_recovery.py tests/integration/test_workspace_history.py tests/unit/test_storage.py. Files changed in backend/blackbox/core/workspace_history.py, README.md and the new recovery test. In frontend, npm run build, npm test and npm run test:e2e -- workspace-panels mobile-scroll passed. Manual opens in app.tsx and workspace-panels.tsx now focus Close. Dismissal restores a visible opener. Automatic reveals are separate. All 20 planner tests passed with python -m pytest -q tests/unit/test_{planner_latency,local_planning_benchmark}.py. Local measurement recorded in docs/phase5-local-planning-benchmark.md.

The automated Phase 5 backlog is complete. On 2026-12-13 the isolated lifecycle rerun passed 26/26 in 127.69 seconds after a fresh build. No changes to code, test deadlines or identity checks were needed in this run. The earlier fixture startup timeouts did not recur. The review document contains the command and all test-call durations. Physical iPhone testing and human review remain open. Seven earlier planning failures were not retested.

## Verified milestones

- 557b793 extended the queued stop lock wait. Isolated wheel checks passed. The complete CLI lifecycle suite subsequently passed in a single run.
- f871cba corrected scoped smoke-test pairing and filename matching. All 75 focused tests passed.

- 57f61d9 compared two prompt formats. Both guessed an action on the ambiguous report.
- 77b1446 added historical workspace reads by exact path with session isolation.
- 698e125 bounded planner recovery and retained revision-specific approvals. The backend baseline was 665 passed, 4 skipped and 10 existing failures. See docs/phase5-planner-recovery.md. Frontend build and 14 tests passed.

## Phase 5 record

1. Done in 51c80b2. Initial unnamed paths require clarification. Replanning checks new paths too. Four API failures reproduced before the fix. Focused pytest across workspace structured proposals, constraints, benchmark, local automation and EZ passed 78 tests with the host resume test deselected.
2. Done in 29cf2f5. The isolated file resume test passed. Host receipt tests required utilities absent here. Added a test-only runner in tests/conftest.py and verified a missing GPU check still stops with partial status. All 15 tests passed with python -m pytest -q tests/integration/test_{ez_local,host_assessment,local_diagnostic_consent}.py. Full suite not rerun. Seven prior planning failures remain outside this milestone.
3. Done in ebc2d2f. See docs/phase5-local-planning-benchmark.md for cold and warm results and cache limitations.
4. Done in d404ec3. /history lists up to five distinct recent paths with UTC receipt metadata and no excerpts. Both tests in tests/integration/test_workspace_history.py passed, including cross-session isolation and malformed receipt fallback.
5. Simulated keyboard, landscape and Activity regression checks passed in 912ab9b. Physical iPhone acceptance remains pending.
6. Candidate notes and focused evidence prepared in docs/phase5-release-review.md. Isolated lifecycle rerun passed. Release held for human review. Physical acceptance and seven historical planning failures remain open.

## Checkpoint protocol

Update this file at start, before lengthy work, after meaningful progress and before stopping. Keep the state, issue, failure count, lease, next prompt, changed files, last verified commit, commands, results and blockers current. Store no credentials, private logs, user data or pairing URLs. Publish checkpoints separately from tested code. Do not claim uncommitted work survived a machine change. On a new machine reconstruct any missing work from the last published checkpoint.
