# Sample and fixture provenance

## Autzen Stadium

The included [Autzen sample](../public/samples/autzen.copc.laz) contains 443,607 points and is 4,539,240 bytes. The upstream data is the PDAL/Data Autzen Stadium survey, flown for Oregon's lidar program by Watershed Sciences in 2010, with classifications distributed by Hobu and the PDAL data contributors. The upstream file is [listed by the COPC specification](https://copc.io/#example-data). This derivative is distributed under [CC BY 4.0](../LICENSES/Autzen-CC-BY-4.0.txt). The upstream repository provides the [license](https://github.com/PDAL/data/blob/master/LICENSE) and the [original data](https://github.com/PDAL/data/blob/master/autzen/autzen-classified.copc.laz).

The source was [the Hobu COPC mirror](https://hobu-lidar.s3.amazonaws.com/autzen-classified.copc.laz) with SHA-256 `db2d56cdfa058bffccdc5d6019dae2fc9c6a551df10a5523c06c76a3e25a27fa`. The local derivative crops to X 636655–638155 and Y 851550–852870 in the source coordinate system, drops withheld points and points outside Z 400–620, keeps every third retained point, and rebuilds the COPC octree with nominal root spacing of 26 source units. The original classification and RGB values are preserved for the retained points. The sample SHA-256 is `74a2eb9e1e8ba89e02a29e0d237bce95671b8b408bcd1b84e15ec1097c9616c2`. In a source checkout the sample is in `public/samples`.

## Browser fixture

`browser/fixtures/survey-offset.copc.laz` is a synthetic 128 × 128 raised surface with RGB and NIR values generated for these tests. The source coordinate offsets are +95,000,000, −84,000,000, and +72,000,000 with scales of 0.001. Its hierarchy includes a separate child page and a node without point payload. This file can be reused under CC0 1.0. SHA-256 `67a106b6f27ead418b456892b14225124a6a002be39c99fdc8a593f298f3208c`.

## Runtime dependencies

The app ships the Apache-2.0 laz-perf 0.0.7 WebAssembly decoder and worker glue. It serves Inter and IBM Plex Mono locally under the SIL Open Font License. The corresponding texts are in [LICENSES](../LICENSES).
