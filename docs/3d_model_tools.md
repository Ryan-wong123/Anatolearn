# 3D Model Compatibility and Import Notes

Updated 22 October 2026. These findings describe the installed Three.js loaders and current upload workflow, not a universal format certification.

| Format | Upload/render support | Constraints |
|---|---|---|
| GLB 2.0 | GLTFLoader | Header/version/length validated; prefer self-contained models |
| glTF 2.0 | GLTFLoader | New uploads require embedded buffers/textures; legacy local companion references are served through owning-model authorization |
| OBJ | OBJLoader | Geometry supported; vertices/faces required; companion MTL/textures are not uploaded as a bundle |
| USDZ | USDLoader | ZIP signature validation; installed Three.js USDLoader handles its supported USDA/USDC subset and embedded assets |
| Unreal UASSET | rejected | Export/convert from the source tool to GLB before upload; it is not a browser runtime format in this app |

Use `three/addons/loaders/USDLoader.js`. The installed USDZLoader is deprecated and delegates to USDLoader. No new rendering dependency was added.

## Import workflow

Export externally created/Sketchfab-sourced content to a supported file, retaining permission to use it. Prefer GLB when the source includes multiple textures/buffers or is an Unreal asset. Upload as a teacher, open the unpublished model to preview it, add annotations, assign its programme and publish when ready. Explicitly enable downloads if students should have the attachment action. Upload limit is 200 MiB.

New glTF files with external URIs are rejected with an instruction to embed dependencies or convert to GLB. The application does not provide an automated conversion service or direct Sketchfab API migration. Model-loader failures are shown in the viewer. Reset works through saved neutral view or automatic model framing.

## Supported sources and what happens to a file from another tool (T042) — 7 December 2026

A file is accepted when its extension is `.glb`, `.gltf`, `.obj` or `.usdz` and its content passes the structure check for that format. Anything else is refused with a message that says what to do. Nothing is stored when a file is refused.

| Source | Result | What to do |
|---|---|---|
| Sketchfab "glTF Binary (.glb)" download, or any single GLB | Accepted. The rotated, scaled root, several meshes, textures, `KHR_texture_transform` and `KHR_materials_emissive_strength` all load. A compressed delivery copy is built (smaller, same look); the original stays for downloads. | Choose the GLB download on Sketchfab. |
| Sketchfab "Original format" or "glTF" download (a `.zip`) | Refused: "A zipped bundle cannot be uploaded…", with advice to choose the download that gives a single .glb (or the OBJ), or to unzip it and upload the .glb or .obj inside. Archives (`.zip`, `.rar`, `.7z`, `.tar`, `.gz`) are never opened. | Download the GLB version, or unzip and upload the GLB inside. |
| glTF with `.bin` or image files beside it | Refused: dependencies must be embedded. | Export with "Embedded" or convert to GLB. |
| glTF with everything embedded as data URIs (also with a byte order mark, as Windows tools write it) | Accepted. Only version 2.0 is accepted; glTF 1.0 is refused. | |
| OBJ | Accepted: CRLF line endings, texture coordinates, normals, a material reference and relative (negative) face indices all pass. The `.mtl` file and textures are not uploaded, so the model shows without its materials. | Use GLB when the look matters. |
| USDZ | Accepted when it is a valid archive containing a USD scene. | |
| `.fbx`, `.blend`, `.dae`, `.stl`, `.ply`, `.3ds`, `.step`, `.max`, `.c4d`, `.ma`, `.mb`, `.abc`, `.x3d`, `.wrl` | Refused: "Files in .fbx format must be exported to GLB from the program that made them first…" (the extension is named). | Export to GLB from Blender or the source program. |
| `.uasset` | Refused with 400: "…Export Unreal .uasset files to GLB first." Owner decision, 11 December 2026 (T022): this stays; the platform does not convert Unreal packages. | In Unreal, use the glTF exporter (or export to FBX and convert to GLB in Blender), then upload the GLB. |
| A file whose content does not match its name (a glTF saved as `.glb`, a zip renamed `.glb`, a truncated GLB) | Refused as an invalid GLB or glTF. | Export again. |

Checked by `backend/tests/importSources.integration.test.js` (the API, including that the owner can fetch the stored file byte for byte) and `tests/e2e/import-sources.spec.mjs` (the viewer draws each accepted variant with no console error). Sketchfab-style files are built by `backend/tests/helpers/makeSketchfabGlb.js`; no file was downloaded from Sketchfab. Models must be used with the permission of their author.

## Verification

`npm run test:models` parses a real OBJ triangle and a USDZ archive with an embedded USDA triangle and verifies renderable geometry. Browser QA rendered a temporary OBJ, selected/moved its annotation and opened linked video. Existing viewer tests cover projection metadata/cache and legacy visual descriptions.

The initial USDZ test exposed an installed USDA parser sensitivity to opening braces on the declaration line; the regression uses declarations and braces on separate lines, compatible with that parser. A broad exporter/USDC/material/animation matrix and testing in all four target browsers remain outstanding. Complex models should be previewed before publication; prefer GLB when a particular USD export is incompatible.

Projection annotations target a source mesh index and store generated geometry in JSONB. Replacing a model's topology can invalidate annotations; there is no in-place topology replacement workflow. A downloaded GLB carries its labels in `extras.anatolearn` (see Downloads, labels and metadata); other formats do not, so use the separate JSON/CSV export when needed.


## Viewer compatibility follow-up — 22 October 2026

In-app Chromium rendered the existing 3.74 MB A1 GLB with its anatomy texture and supported rotate/zoom/reset. An embedded checker-textured glTF fixture with shared geometry/materials across translated/rotated nodes supported projected highlight creation, moving point/highlight/filled-region annotations onto the second mesh, reload and cached geometry reuse. The moved annotation retained its ID/video link. Both projected caches were persisted on mesh index 1 after teacher reload (99 and 72 position values in this fixture).

Default framing now considers horizontal as well as vertical field of view; clipping scales with model size. Saved neutral poses remain authoritative. Teardown deduplicates geometry/material/texture disposal and releases ImageBitmaps, skeleton buffers and the renderer context. Five SPA entry/exit cycles left one canvas in the viewer and zero in the gallery; this is not a GPU-memory or long-duration performance certification.

Supported upload formats and conversion requirements are unchanged. Region rendering/editing/moving/reload was tested using a stored polygon; a complete hand-drawn polygon authoring gesture and broad binary-USDC/animated/skinned asset compatibility remain unverified. The OBJ/USDZ parser tests still pass.

## Downloads, labels and metadata (FR-47, FR-48)

Checked 7 December 2026 by `anatolearn/backend/tests/modelDownloadMetadata.integration.test.js`.

- **What the downloaded file is:** the model as it was uploaded, with one addition for GLB. A GLB that has labels is sent with those labels written into the root `extras` of its own JSON (`extras.anatolearn`); the binary chunk (geometry and textures), every name and every extra the file already had are untouched (checked byte for byte). GLB without labels, glTF, OBJ and USDZ are sent exactly as uploaded (same hash). The compressed delivery copy used for viewing is never what is downloaded. Formats offered for download are the uploaded ones (GLB, glTF, OBJ, USDZ); `.uasset` is not accepted (see the upload message), so it cannot be downloaded. Everything the file holds itself is kept: a GLB's copyright, scene, node and mesh names and extras; an OBJ's comments, object and group names and its material reference (`mtllib`, `usemtl`).
- **What is embedded (FR-48, GLB only):** `extras.anatolearn` = `{ format: "anatolearn-labels", version: 1, model: <title>, labels: [{ id, type, label, description, color, data }] }`, in label order, read from the database at download time, so a label added, edited or deleted is in the next download. `data` is the label's own stored data (3D `position`, `view`, region or projection data) in the coordinate space the viewer uses for that model; a projected region's cached mesh copy (`cachedGeometry`) is left out because it can be rebuilt. The labels are the same ones the downloading user can already see in the viewer.
- **Why only GLB:** a GLB is a JSON document plus binary data, so extras can be added without decoding or re-encoding anything. OBJ has no metadata block, a glTF that is not a single GLB would need its separate files rewritten, and USDZ is an archive in a format this platform only reads. For those, labels leave through the JSON/CSV export below.
- **Safety limits:** the file is rewritten in memory only up to `DOWNLOAD_EMBED_MAX_MB` (default 100); a larger or unreadable GLB is sent as uploaded. Nothing is stored: the stored original is never changed.
- **How labels leave the platform:** teachers can export a model's labels (text, description, colour, 3D position and view) as JSON or CSV with `GET /api/models/:id/annotations/export` (`?format=csv`). Students cannot; another teacher can export only models they can read (not another teacher's draft); signed-out requests are refused. In CSV a label that starts with `=`, `+`, `-` or `@` is prefixed with a quote so a spreadsheet does not run it.
- **Reading FR-48:** "preserve associated labels and metadata when downloadable formats support embedded metadata" is met: metadata a file already carries is kept in every format, and the app's labels are embedded where the format can hold them without rewriting its data (GLB). Decided and built 7 December 2026 (T049).
