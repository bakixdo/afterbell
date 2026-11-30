// Encode PNG frames + a WAV score into an X-ready MP4 (H.264 High, yuv420, AAC) with macOS AVFoundation.
// swift brand/x/video/encode.swift <framesDir> <fps> <audio.wav> <out.mp4>
import AVFoundation
import CoreGraphics
import ImageIO
import Foundation

let args = CommandLine.arguments
guard args.count == 5, let fps = Int32(args[2]) else { print("usage: encode.swift <framesDir> <fps> <audio.wav> <out.mp4>"); exit(1) }
let framesDir = URL(fileURLWithPath: args[1]), audioURL = URL(fileURLWithPath: args[3]), outURL = URL(fileURLWithPath: args[4])
try? FileManager.default.removeItem(at: outURL)

let frames = try FileManager.default.contentsOfDirectory(atPath: framesDir.path).filter { $0.hasSuffix(".png") }.sorted()
guard !frames.isEmpty else { print("no frames"); exit(1) }
let W = 1920, H = 1080

let writer = try AVAssetWriter(outputURL: outURL, fileType: .mp4)
writer.shouldOptimizeForNetworkUse = true
let vIn = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: W, AVVideoHeightKey: H,
  AVVideoCompressionPropertiesKey: [
    AVVideoAverageBitRateKey: 16_000_000, AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
    AVVideoMaxKeyFrameIntervalKey: Int(fps) * 2, AVVideoExpectedSourceFrameRateKey: Int(fps),
  ],
  AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
    AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
])
vIn.expectsMediaDataInRealTime = false
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: vIn, sourcePixelBufferAttributes: [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: W, kCVPixelBufferHeightKey as String: H,
])
writer.add(vIn)

// audio: decode the WAV to PCM, re-encode as AAC
let asset = AVURLAsset(url: audioURL)
let aTrack = asset.tracks(withMediaType: .audio).first!
let reader = try AVAssetReader(asset: asset)
let aOut = AVAssetReaderTrackOutput(track: aTrack, outputSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 16,
  AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false])
reader.add(aOut)
let aIn = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000,
  AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 192_000])
aIn.expectsMediaDataInRealTime = false
writer.add(aIn)

writer.startWriting(); reader.startReading()
writer.startSession(atSourceTime: .zero)

// Feed video and audio in parallel: the MP4 writer interleaves them and stalls if one side waits for the other.
let cs = CGColorSpace(name: CGColorSpace.sRGB)!
let videoEnd = CMTime(value: CMTimeValue(frames.count), timescale: fps)
let group = DispatchGroup()
group.enter(); group.enter()

var vi = 0
vIn.requestMediaDataWhenReady(on: DispatchQueue(label: "video")) {
  while vIn.isReadyForMoreMediaData {
    if vi >= frames.count { vIn.markAsFinished(); group.leave(); return }
    let name = frames[vi]
  let src = CGImageSourceCreateWithURL(framesDir.appendingPathComponent(name) as CFURL, nil)!
  let img = CGImageSourceCreateImageAtIndex(src, 0, nil)!
  var pb: CVPixelBuffer?
  CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &pb)
  CVPixelBufferLockBaseAddress(pb!, [])
  let ctx = CGContext(data: CVPixelBufferGetBaseAddress(pb!), width: W, height: H, bitsPerComponent: 8,
    bytesPerRow: CVPixelBufferGetBytesPerRow(pb!), space: cs,
    bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
  ctx.draw(img, in: CGRect(x: 0, y: 0, width: W, height: H))
  CVPixelBufferUnlockBaseAddress(pb!, [])
  adaptor.append(pb!, withPresentationTime: CMTime(value: CMTimeValue(vi), timescale: fps))
    vi += 1
  }
}

aIn.requestMediaDataWhenReady(on: DispatchQueue(label: "audio")) {
  while aIn.isReadyForMoreMediaData {
    guard let sb = aOut.copyNextSampleBuffer(), CMSampleBufferGetPresentationTimeStamp(sb) < videoEnd else {
      aIn.markAsFinished(); group.leave(); return
    }
    aIn.append(sb)
  }
}
group.wait()
writer.endSession(atSourceTime: videoEnd)

let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
done.wait()
if writer.status != .completed { print("failed:", writer.error as Any); exit(1) }
print("wrote \(outURL.path) — \(frames.count) frames @ \(fps)fps")
