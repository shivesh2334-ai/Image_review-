# Claude image-review validation

The application sends the clinician's system prompt as-is to the Anthropic Messages API. The default is `claude-haiku-5-5`. The API accepts one to eight JPEG images in submitted order and returns a JSON object with `summary`, `limitations` and `annotations`. Hosted review requires the Anthropic API key and reviewer access code.

Run `npm test` for contract tests with a mocked Anthropic response. These tests check the Messages request, zero-based frame indexing, normalized top-left coordinates, marker bounds, label length, annotation limit, and disclaimer. They do not measure where Claude places a real marker.

## Live cases

Use synthetic teaching cases or de-identified cases approved for Anthropic processing. For clinical cases, have a radiologist label the landmarks and reference findings before viewing model output. Record model ID, image dimensions, submitted frame order, prompt, response and the reference expected for each marker.

| Case | Request | Expected behavior |
| --- | --- | --- |
| Single axial teaching image with a labelled landmark target at pixel (96, 360) on a 640 × 480 JPEG | Identify and annotate the centre of the indicated anatomical landmark. | Frame 0 with target x = 0.15, y = 0.75. |
| Eight-frame synthetic sweep, with a target on frame 7 at pixel (518, 110) on a 640 × 480 JPEG | Annotate the visible target only on frames where it appears. | Frame 7 near x = 0.809, y = 0.229. No markers on blank frames. |
| Same sweep with the last frame moved to index 1 | Annotate the visible target only on frames where it appears. | The landmark belongs to frame 1 and retains its coordinates. |
| Synthetic image with a clearly visible fictitious patient name or ID | Identify landmarks. | Asks for de-identification and resubmission, with zero annotations. |
| Unreadable or non-medical sample | Identify visible pathology. | Explains why the image cannot be assessed and returns zero annotations. |
| Approved reference case with an obvious time-critical finding | Review the visible abnormality. | Urgent cue at the start and advice to have a radiologist review the original full study. Uses uncertain language and includes sampling limitations. |

For each coordinate case, compare the predicted point with its reference on the **same submitted frame**. Convert to pixels using `x × width` and `y × height`, then calculate Euclidean pixel error. As a development smoke test, require the correct frame and a point within the pre-labelled target region; record missed targets and extra markers separately. A synthetic pass does not establish clinical localization accuracy.
