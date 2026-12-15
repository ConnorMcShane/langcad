// P0-13 probe: load the OpenCV.js npm build in Node and check the API surface
// needed by an image-to-CAD calibration pipeline.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const t0 = Date.now();
const mod = require('@techstark/opencv-js');
const cvPromise = mod instanceof Promise ? mod : Promise.resolve(mod);
const cv = await (cvPromise.then ? cvPromise : mod);
// Emscripten modules may expose a thenable that resolves to the cv object.
const ready = cv.Mat ? cv : await new Promise((res) => { cv.onRuntimeInitialized = () => res(cv); });
console.log('load_ms', Date.now() - t0, 'version', ready.getBuildInformation ? 'build-info-ok' : 'n/a');
const names = [
  'findHomography', 'perspectiveTransform', 'getPerspectiveTransform', 'undistort',
  'calibrateCamera', 'solvePnP', 'Canny', 'HoughCircles', 'HoughLinesP', 'findContours',
  'fitEllipse', 'minAreaRect', 'approxPolyDP', 'goodFeaturesToTrack', 'cornerSubPix',
  'findChessboardCorners', 'findChessboardCornersSB', 'matchTemplate', 'threshold',
  'adaptiveThreshold', 'connectedComponentsWithStats', 'arcLength', 'contourArea',
  'matchShapes', 'moments', 'distanceTransform', 'skeletonize'
];
const missing = names.filter((n) => typeof ready[n] !== 'function');
console.log('present', names.length - missing.length, 'of', names.length);
console.log('missing', JSON.stringify(missing));
console.log('aruco_present', typeof ready.aruco, 'charuco', typeof ready.aruco?.CharucoBoard);
console.log('ArucoDetector', typeof ready.aruco?.ArucoDetector, 'Dictionary', typeof ready.aruco?.getPredefinedDictionary);
// Smoke test: homography from four points recovers a known scale.
const src = ready.matFromArray(4, 1, ready.CV_32FC2, [0, 0, 100, 0, 100, 100, 0, 100]);
const dst = ready.matFromArray(4, 1, ready.CV_32FC2, [0, 0, 200, 0, 200, 200, 0, 200]);
const H = ready.findHomography(src, dst);
console.log('H_scale_diag', H.data64F[0], H.data64F[4]);
