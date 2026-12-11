# Dive-and-Orbit benchmark

Measured December 10, 2026 on a Mac14,15 with Apple M2, 8 GiB RAM, and macOS 27.2.1 (26B131). The run used headed Google Chrome 158.0.8127.108 and the ANGLE Metal Apple M2 renderer. The browser content viewport was 1440 × 900 CSS pixels at device scale 1. The WebGL canvas was 1021 × 508 CSS pixels in both runs.

The input was [Hobu’s icechip-example.copc.laz](https://hobu-lidar.s3.amazonaws.com/icechip-example.copc.laz), a format-6 COPC with 43,612,476 points and 191,328,214 bytes. Its CRS metadata describes WGS 84 (G1762) geocentric Cartesian coordinates and the header names PDAL 2.7.2 on UAF’s Athena cluster. SHA-256 `3a455e9b006bb1f1a93a49daf208bd2ac5190d3bcd58ea22622f0ca704fa2f5e`.

The benchmark selected the same dense region of the first decoded coarse chunk in both runs and used the same final pose and 1.5 CSS px target. The replay holds the overview for 0.45 seconds, dives for 1.95 seconds, and orbits for 2.65 seconds. It then waits up to 25 seconds to report convergence or a limiting condition. Each budget uses a fresh browser context and worker in the same Chrome process. The runner reads the file once to check its checksum before opening Chrome, which warms the OS file cache. It opens the native file input in the production build.

| Measure | 4 MiB | 64 MiB |
| --- | ---: | ---: |
| Open to first point draw submitted | 126.9 ms | 67.6 ms |
| Stop to target or limiting condition | Unreachable, budget limited at stop (24 chunks) | Reached at stop (0.0 ms) |
| File bytes read at first draw | 219,715 (0.115%) | 219,715 (0.115%) |
| Total bytes read | 5,671,555 | 11,181,666 |
| Peak allocated point-buffer capacity | 4,193,744 B | 25,544,496 B |
| Peak allocated plus reserved point capacity | 4,193,744 B | 25,544,496 B |
| Peak charged staging | 2,567,324 B | 2,567,324 B |
| Peak observed WASM heap | 6,619,136 B | 6,619,136 B |
| Peak points submitted for drawing | 262,109 | 1,197,598 |
| Points submitted at settle | 261,086 | 1,083,602 |
| Evictions | 54 | 0 |
| Moving frame interval p50 / p95 / p99 | 16.7 / 17.4 / 17.6 ms | 16.7 / 16.8 / 17.4 ms |
| Tracked budget overruns / superseded uploads | 0 / 0 | 0 / 0 |

Frame intervals use successive `requestAnimationFrame` timestamps during the dive and orbit, excluding the overview hold and settle period. Each run had 275 movement samples, summarized by nearest-rank percentiles. First draw comes from the first frame that submits points with WebGL. The timing measurements describe these two runs. The hard checks depend on counts, ranges, and session identifiers.

At 64 MiB the app retained buffers as the camera moved, read nearly twice as many bytes, and submitted 4.15× as many points at the settled view. With 4 MiB the scheduler reused capacity through eviction and stopped with 24 requested chunks over budget. Both runs submitted their first draw after reading 0.115% of the file.

The [reproduction commands](../README.md#browser-checks-and-replay) download the benchmark file and generate `summary.json`, `dive-4mib.json`, and `dive-64mib.json` locally.
