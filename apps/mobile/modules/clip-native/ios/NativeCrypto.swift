import CommonCrypto
import CryptoKit
import Foundation
import ImageIO
import Security
import UIKit
import UniformTypeIdentifiers

enum NativeCryptoError: Error, LocalizedError {
  case invalidBase64Url
  case invalidKeyLength
  case invalidEnvelope
  case invalidBlobHeader
  case invalidUtf8
  case invalidIterations
  case pbkdf2Failed(Int32)
  case randomGenerationFailed(OSStatus)
  case invalidCount
  case invalidFileUri
  case imageDecodeFailed
  case imageEncodeFailed
  case imageTooLarge

  var errorDescription: String? {
    switch self {
    case .invalidBase64Url:
      return "Invalid base64url string."
    case .invalidKeyLength:
      return "Expected a 32-byte (256-bit) key."
    case .invalidEnvelope:
      return "Invalid encrypted text envelope."
    case .invalidBlobHeader:
      return "Invalid encrypted binary blob header or length."
    case .invalidUtf8:
      return "Decrypted payload is not valid UTF-8."
    case .invalidIterations:
      return "PBKDF2 iteration count must be positive."
    case .pbkdf2Failed(let status):
      return "PBKDF2 key derivation failed with CommonCrypto status \(status)."
    case .randomGenerationFailed(let status):
      return "SecRandomCopyBytes failed with status \(status)."
    case .invalidCount:
      return "Requested random byte count is out of range."
    case .invalidFileUri:
      return "Invalid file URI."
    case .imageDecodeFailed:
      return "Failed to decode image data."
    case .imageEncodeFailed:
      return "Failed to encode processed image."
    case .imageTooLarge:
      return "Image exceeds maximum allowed byte size even after downscaling."
    }
  }
}

struct PreparedImageResult {
  let uri: String
  let thumbUri: String
  let width: Int
  let height: Int
  let mimeType: String
  let byteSize: Int
  let thumbByteSize: Int
  let downscaled: Bool

  func toDictionary() -> [String: Any] {
    return [
      "uri": uri,
      "thumbUri": thumbUri,
      "width": width,
      "height": height,
      "mimeType": mimeType,
      "byteSize": byteSize,
      "thumbByteSize": thumbByteSize,
      "downscaled": downscaled
    ]
  }
}

enum NativeCrypto {
  // IMMUTABLE cryptographic protocol domain separators (never derived from brand config).
  static let domainVaultId = "cv:id:v1:"
  static let domainAuth = "cv:auth:v1"
  static let domainEnc = "cv:enc:v1"
  static let domainDedup = "cv:dedup:v1"

  static let defaultMaxImageBytes = 10 * 1024 * 1024
  static let defaultMaxImageDimension = 2048
  static let defaultThumbMaxDimension = 320

  // MARK: - Encoding Helpers

  static func base64UrlEncode(_ data: Data) -> String {
    return data.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  static func base64UrlDecode(_ input: String) throws -> Data {
    var base64 = input
      .trimmingCharacters(in: .whitespacesAndNewlines)
      .replacingOccurrences(of: "=", with: "")
      .replacingOccurrences(of: "-", with: "+")
      .replacingOccurrences(of: "_", with: "/")
    let remainder = base64.count % 4
    if remainder == 1 {
      throw NativeCryptoError.invalidBase64Url
    } else if remainder == 2 {
      base64.append("==")
    } else if remainder == 3 {
      base64.append("=")
    }
    guard let data = Data(base64Encoded: base64) else {
      throw NativeCryptoError.invalidBase64Url
    }
    return data
  }

  static func hexEncode<S: Sequence>(_ bytes: S) -> String where S.Element == UInt8 {
    return bytes.map { String(format: "%02x", $0) }.joined()
  }

  static func fileURL(from uri: String) throws -> URL {
    let trimmed = uri.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else {
      throw NativeCryptoError.invalidFileUri
    }
    if trimmed.hasPrefix("file://") {
      if let url = URL(string: trimmed), url.isFileURL {
        return url
      }
      let stripped = String(trimmed.dropFirst("file://".count))
      let decoded = stripped.removingPercentEncoding ?? stripped
      return URL(fileURLWithPath: decoded)
    }
    return URL(fileURLWithPath: trimmed)
  }

  // MARK: - Key Derivation & Symmetric Encryption

  static func deriveVaultKeys(vaultKeyB64: String) throws -> [String: String] {
    let keyData = try base64UrlDecode(vaultKeyB64)
    guard keyData.count == 32 else {
      throw NativeCryptoError.invalidKeyLength
    }

    var idInput = Data(domainVaultId.utf8)
    idInput.append(keyData)
    let idDigest = SHA256.hash(data: idInput)
    let vaultId = String(hexEncode(idDigest).prefix(32))

    let ikm = SymmetricKey(data: keyData)
    let emptySalt = Data()

    let authKey = HKDF<SHA256>.deriveKey(
      inputKeyMaterial: ikm,
      salt: emptySalt,
      info: Data(domainAuth.utf8),
      outputByteCount: 32
    )
    let encKey = HKDF<SHA256>.deriveKey(
      inputKeyMaterial: ikm,
      salt: emptySalt,
      info: Data(domainEnc.utf8),
      outputByteCount: 32
    )
    let dedupKey = HKDF<SHA256>.deriveKey(
      inputKeyMaterial: ikm,
      salt: emptySalt,
      info: Data(domainDedup.utf8),
      outputByteCount: 32
    )

    return [
      "vaultId": vaultId,
      "authSecret": base64UrlEncode(authKey.withUnsafeBytes { Data($0) }),
      "encKeyB64": base64UrlEncode(encKey.withUnsafeBytes { Data($0) }),
      "dedupKeyB64": base64UrlEncode(dedupKey.withUnsafeBytes { Data($0) })
    ]
  }

  static func encryptText(encKeyB64: String, plaintext: String, aad: String) throws -> String {
    let keyData = try base64UrlDecode(encKeyB64)
    guard keyData.count == 32 else {
      throw NativeCryptoError.invalidKeyLength
    }

    let key = SymmetricKey(data: keyData)
    let nonce = AES.GCM.Nonce()
    let sealedBox = try AES.GCM.seal(
      Data(plaintext.utf8),
      using: key,
      nonce: nonce,
      authenticating: Data(aad.utf8)
    )

    let ivData = sealedBox.nonce.withUnsafeBytes { Data($0) }
    var ctAndTag = Data(capacity: sealedBox.ciphertext.count + sealedBox.tag.count)
    ctAndTag.append(sealedBox.ciphertext)
    ctAndTag.append(sealedBox.tag)

    return "v1.\(base64UrlEncode(ivData)).\(base64UrlEncode(ctAndTag))"
  }

  static func decryptText(encKeyB64: String, envelope: String, aad: String) throws -> String {
    let keyData = try base64UrlDecode(encKeyB64)
    guard keyData.count == 32 else {
      throw NativeCryptoError.invalidKeyLength
    }

    let parts = envelope.split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count == 3, parts[0] == "v1" else {
      throw NativeCryptoError.invalidEnvelope
    }

    let ivData = try base64UrlDecode(String(parts[1]))
    guard ivData.count == 12 else {
      throw NativeCryptoError.invalidEnvelope
    }

    let ctAndTag = try base64UrlDecode(String(parts[2]))
    guard ctAndTag.count >= 16 else {
      throw NativeCryptoError.invalidEnvelope
    }

    let tagStart = ctAndTag.count - 16
    let ciphertext = ctAndTag.subdata(in: 0..<tagStart)
    let tag = ctAndTag.subdata(in: tagStart..<ctAndTag.count)

    let key = SymmetricKey(data: keyData)
    let nonce = try AES.GCM.Nonce(data: ivData)
    let sealedBox = try AES.GCM.SealedBox(nonce: nonce, ciphertext: ciphertext, tag: tag)
    let plaintextData = try AES.GCM.open(sealedBox, using: key, authenticating: Data(aad.utf8))

    guard let plaintext = String(data: plaintextData, encoding: .utf8) else {
      throw NativeCryptoError.invalidUtf8
    }
    return plaintext
  }

  static func encryptFile(
    encKeyB64: String,
    inputUri: String,
    outputUri: String,
    aad: String
  ) throws -> [String: Int] {
    let keyData = try base64UrlDecode(encKeyB64)
    guard keyData.count == 32 else {
      throw NativeCryptoError.invalidKeyLength
    }

    let inputURL = try fileURL(from: inputUri)
    let outputURL = try fileURL(from: outputUri)
    let plaintextData = try Data(contentsOf: inputURL, options: .mappedIfSafe)

    let key = SymmetricKey(data: keyData)
    let nonce = AES.GCM.Nonce()
    let sealedBox = try AES.GCM.seal(
      plaintextData,
      using: key,
      nonce: nonce,
      authenticating: Data(aad.utf8)
    )

    let ivData = sealedBox.nonce.withUnsafeBytes { Data($0) }
    var output = Data(capacity: 1 + ivData.count + sealedBox.ciphertext.count + sealedBox.tag.count)
    output.append(0x01)
    output.append(ivData)
    output.append(sealedBox.ciphertext)
    output.append(sealedBox.tag)

    try FileManager.default.createDirectory(
      at: outputURL.deletingLastPathComponent(),
      withIntermediateDirectories: true
    )
    try output.write(to: outputURL, options: .atomic)

    return ["byteSize": output.count]
  }

  static func decryptFile(
    encKeyB64: String,
    inputUri: String,
    outputUri: String,
    aad: String
  ) throws -> [String: Int] {
    let keyData = try base64UrlDecode(encKeyB64)
    guard keyData.count == 32 else {
      throw NativeCryptoError.invalidKeyLength
    }

    let inputURL = try fileURL(from: inputUri)
    let outputURL = try fileURL(from: outputUri)
    let blob = try Data(contentsOf: inputURL, options: .mappedIfSafe)

    guard blob.count >= 1 + 12 + 16, blob[blob.startIndex] == 0x01 else {
      throw NativeCryptoError.invalidBlobHeader
    }

    let ivData = blob.subdata(in: 1..<13)
    let tagStart = blob.count - 16
    let ciphertext = blob.subdata(in: 13..<tagStart)
    let tag = blob.subdata(in: tagStart..<blob.count)

    let key = SymmetricKey(data: keyData)
    let nonce = try AES.GCM.Nonce(data: ivData)
    let sealedBox = try AES.GCM.SealedBox(nonce: nonce, ciphertext: ciphertext, tag: tag)
    let plaintextData = try AES.GCM.open(sealedBox, using: key, authenticating: Data(aad.utf8))

    try FileManager.default.createDirectory(
      at: outputURL.deletingLastPathComponent(),
      withIntermediateDirectories: true
    )
    try plaintextData.write(to: outputURL, options: .atomic)

    return ["byteSize": plaintextData.count]
  }

  static func hmacDedup(dedupKeyB64: String, normalizedText: String) throws -> String {
    let keyData = try base64UrlDecode(dedupKeyB64)
    guard !keyData.isEmpty else {
      throw NativeCryptoError.invalidKeyLength
    }

    let key = SymmetricKey(data: keyData)
    let mac = HMAC<SHA256>.authenticationCode(for: Data(normalizedText.utf8), using: key)
    return base64UrlEncode(mac.withUnsafeBytes { Data($0) })
  }

  static func pbkdf2PairingDerive(
    pin: String,
    saltB64: String,
    iterations: Int
  ) throws -> [String: String] {
    guard iterations > 0, iterations <= Int(UInt32.max) else {
      throw NativeCryptoError.invalidIterations
    }

    let saltData = try base64UrlDecode(saltB64)
    let passwordCString = Array(pin.utf8CString)
    let passwordLength = max(0, passwordCString.count - 1)
    var saltBytes = [UInt8](saltData)
    if saltBytes.isEmpty {
      saltBytes.append(0)
    }

    var derivedKey = [UInt8](repeating: 0, count: 64)
    let status: Int32 = passwordCString.withUnsafeBufferPointer { passwordPtr in
      saltBytes.withUnsafeBufferPointer { saltPtr in
        CCKeyDerivationPBKDF(
          CCPBKDFAlgorithm(kCCPBKDF2),
          passwordPtr.baseAddress,
          passwordLength,
          saltPtr.baseAddress,
          saltData.count,
          CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
          UInt32(iterations),
          &derivedKey,
          derivedKey.count
        )
      }
    }

    guard status == kCCSuccess else {
      throw NativeCryptoError.pbkdf2Failed(status)
    }

    let claimVerifierBytes = Data(derivedKey[0..<32])
    let wrapKeyBytes = Data(derivedKey[32..<64])
    let verifierHash = SHA256.hash(data: claimVerifierBytes)

    return [
      "claimVerifierB64": base64UrlEncode(claimVerifierBytes),
      "verifierHashHex": hexEncode(verifierHash),
      "wrapKeyB64": base64UrlEncode(wrapKeyBytes)
    ]
  }

  static func randomBytesB64(count: Int) throws -> String {
    guard count > 0, count <= 1_048_576 else {
      throw NativeCryptoError.invalidCount
    }

    var bytes = [UInt8](repeating: 0, count: count)
    let status = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
    guard status == errSecSuccess else {
      throw NativeCryptoError.randomGenerationFailed(status)
    }

    return base64UrlEncode(Data(bytes))
  }

  // MARK: - Clipboard Image Copy

  static func copyImageFromFile(fileUri: String) -> Bool {
    guard let url = try? fileURL(from: fileUri) else {
      return false
    }
    guard let image = UIImage(contentsOfFile: url.path) else {
      return false
    }

    if Thread.isMainThread {
      UIPasteboard.general.image = image
    } else {
      DispatchQueue.main.sync {
        UIPasteboard.general.image = image
      }
    }
    return true
  }

  // MARK: - Native Image Pipeline (HEIC/RAW -> JPEG or Alpha PNG + 320px Thumb)

  static func prepareImageFromFile(
    inputUri: String,
    maxBytes: Int = defaultMaxImageBytes,
    maxDimension: Int = defaultMaxImageDimension,
    thumbMaxDimension: Int = defaultThumbMaxDimension
  ) throws -> PreparedImageResult {
    let url = try fileURL(from: inputUri)
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else {
      throw NativeCryptoError.imageDecodeFailed
    }
    return try prepareImage(
      fromImageSource: source,
      maxBytes: maxBytes,
      maxDimension: maxDimension,
      thumbMaxDimension: thumbMaxDimension
    )
  }

  static func prepareImage(
    fromData data: Data,
    maxBytes: Int = defaultMaxImageBytes,
    maxDimension: Int = defaultMaxImageDimension,
    thumbMaxDimension: Int = defaultThumbMaxDimension
  ) throws -> PreparedImageResult {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else {
      throw NativeCryptoError.imageDecodeFailed
    }
    return try prepareImage(
      fromImageSource: source,
      maxBytes: maxBytes,
      maxDimension: maxDimension,
      thumbMaxDimension: thumbMaxDimension
    )
  }

  static func prepareImage(
    fromUIImage image: UIImage,
    maxBytes: Int = defaultMaxImageBytes,
    maxDimension: Int = defaultMaxImageDimension,
    thumbMaxDimension: Int = defaultThumbMaxDimension
  ) throws -> PreparedImageResult {
    let effectiveMaxBytes = max(16 * 1024, maxBytes)
    let effectiveMaxDim = max(64, maxDimension)
    let effectiveThumbDim = max(32, thumbMaxDimension)

    guard let upright = normalizedCGImage(from: image) else {
      throw NativeCryptoError.imageDecodeFailed
    }

    let originalMaxSide = max(upright.width, upright.height)
    let downscaled = originalMaxSide > effectiveMaxDim
    let workingImage: CGImage
    if downscaled {
      guard let resized = resizeCGImage(upright, maxDimension: effectiveMaxDim, opaque: false) else {
        throw NativeCryptoError.imageDecodeFailed
      }
      workingImage = resized
    } else {
      workingImage = upright
    }

    return try encodeAndWritePreparedImage(
      cgImage: workingImage,
      initialDownscaled: downscaled,
      maxBytes: effectiveMaxBytes,
      thumbMaxDimension: effectiveThumbDim
    )
  }

  private static func prepareImage(
    fromImageSource source: CGImageSource,
    maxBytes: Int,
    maxDimension: Int,
    thumbMaxDimension: Int
  ) throws -> PreparedImageResult {
    let effectiveMaxBytes = max(16 * 1024, maxBytes)
    let effectiveMaxDim = max(64, maxDimension)
    let effectiveThumbDim = max(32, thumbMaxDimension)

    var orientedWidth = 0
    var orientedHeight = 0
    if let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] {
      let rawWidth = (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue ?? 0
      let rawHeight = (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue ?? 0
      let orientation = (properties[kCGImagePropertyOrientation] as? NSNumber)?.uint32Value ?? 1
      if orientation >= 5 && orientation <= 8 {
        orientedWidth = rawHeight
        orientedHeight = rawWidth
      } else {
        orientedWidth = rawWidth
        orientedHeight = rawHeight
      }
    }

    let originalMaxSide = max(orientedWidth, orientedHeight)
    var downscaled = originalMaxSide > effectiveMaxDim
    let decodedImage: CGImage

    if originalMaxSide > 0 {
      let targetMaxPixel = min(originalMaxSide, effectiveMaxDim)
      let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceShouldCacheImmediately: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: targetMaxPixel
      ]
      if let thumb = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) {
        decodedImage = thumb
      } else if let full = CGImageSourceCreateImageAtIndex(source, 0, nil) {
        if max(full.width, full.height) > effectiveMaxDim {
          downscaled = true
          guard let resized = resizeCGImage(full, maxDimension: effectiveMaxDim, opaque: false) else {
            throw NativeCryptoError.imageDecodeFailed
          }
          decodedImage = resized
        } else {
          decodedImage = full
        }
      } else {
        throw NativeCryptoError.imageDecodeFailed
      }
    } else {
      guard let full = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
        throw NativeCryptoError.imageDecodeFailed
      }
      if max(full.width, full.height) > effectiveMaxDim {
        downscaled = true
        guard let resized = resizeCGImage(full, maxDimension: effectiveMaxDim, opaque: false) else {
          throw NativeCryptoError.imageDecodeFailed
        }
        decodedImage = resized
      } else {
        decodedImage = full
      }
    }

    return try encodeAndWritePreparedImage(
      cgImage: decodedImage,
      initialDownscaled: downscaled,
      maxBytes: effectiveMaxBytes,
      thumbMaxDimension: effectiveThumbDim
    )
  }

  private static func encodeAndWritePreparedImage(
    cgImage: CGImage,
    initialDownscaled: Bool,
    maxBytes: Int,
    thumbMaxDimension: Int
  ) throws -> PreparedImageResult {
    var downscaled = initialDownscaled
    var finalImage = cgImage
    var finalData: Data?
    var mimeType = "image/jpeg"
    var fileExt = "jpg"

    // Keep PNG only when an alpha channel is present and the PNG fits within maxBytes.
    if hasAlphaChannel(cgImage) {
      let pngData: Data? = autoreleasepool {
        encodeCGImage(cgImage, uti: UTType.png.identifier, quality: nil)
      }
      if let pngData, pngData.count <= maxBytes {
        finalData = pngData
        mimeType = "image/png"
        fileExt = "png"
      }
    }

    // Otherwise transcode to JPEG, iteratively stepping down quality and dimensions if needed.
    if finalData == nil {
      var candidateImage = hasAlphaChannel(cgImage)
        ? (flattenToOpaqueRGB(cgImage) ?? cgImage)
        : cgImage

      let initialQualities: [CGFloat] = [0.86, 0.76, 0.65, 0.54]
      for quality in initialQualities {
        let encoded: Data? = autoreleasepool {
          encodeCGImage(candidateImage, uti: UTType.jpeg.identifier, quality: quality)
        }
        if let encoded, encoded.count <= maxBytes {
          finalData = encoded
          finalImage = candidateImage
          mimeType = "image/jpeg"
          fileExt = "jpg"
          break
        }
      }

      var attempts = 0
      while finalData == nil && attempts < 6 {
        attempts += 1
        let currentMax = max(candidateImage.width, candidateImage.height)
        guard currentMax > 256 else {
          break
        }
        let nextMax = max(256, Int(Double(currentMax) * 0.75))
        guard let smaller = resizeCGImage(candidateImage, maxDimension: nextMax, opaque: true) else {
          break
        }
        candidateImage = smaller
        downscaled = true

        let retryQualities: [CGFloat] = [0.80, 0.68, 0.56, 0.45]
        for quality in retryQualities {
          let encoded: Data? = autoreleasepool {
            encodeCGImage(candidateImage, uti: UTType.jpeg.identifier, quality: quality)
          }
          if let encoded, encoded.count <= maxBytes {
            finalData = encoded
            finalImage = candidateImage
            mimeType = "image/jpeg"
            fileExt = "jpg"
            break
          }
        }
      }
    }

    guard let outputData = finalData else {
      throw NativeCryptoError.imageTooLarge
    }

    // Generate 320px JPEG thumbnail in temp directory.
    let thumbImage: CGImage
    if max(finalImage.width, finalImage.height) > thumbMaxDimension {
      thumbImage = resizeCGImage(finalImage, maxDimension: thumbMaxDimension, opaque: true) ?? finalImage
    } else if hasAlphaChannel(finalImage) {
      thumbImage = flattenToOpaqueRGB(finalImage) ?? finalImage
    } else {
      thumbImage = finalImage
    }

    guard let thumbData = autoreleasepool(invoking: {
      encodeCGImage(thumbImage, uti: UTType.jpeg.identifier, quality: 0.76)
    }) else {
      throw NativeCryptoError.imageEncodeFailed
    }

    let preparedDir = FileManager.default.temporaryDirectory
      .appendingPathComponent("xclip-prepared", isDirectory: true)
    try FileManager.default.createDirectory(at: preparedDir, withIntermediateDirectories: true)

    let id = UUID().uuidString.lowercased()
    let fullURL = preparedDir.appendingPathComponent("\(id).\(fileExt)")
    let thumbURL = preparedDir.appendingPathComponent("\(id)-thumb.jpg")

    try outputData.write(to: fullURL, options: .atomic)
    try thumbData.write(to: thumbURL, options: .atomic)

    return PreparedImageResult(
      uri: fullURL.absoluteString,
      thumbUri: thumbURL.absoluteString,
      width: finalImage.width,
      height: finalImage.height,
      mimeType: mimeType,
      byteSize: outputData.count,
      thumbByteSize: thumbData.count,
      downscaled: downscaled
    )
  }

  private static func hasAlphaChannel(_ cgImage: CGImage) -> Bool {
    switch cgImage.alphaInfo {
    case .first, .last, .premultipliedFirst, .premultipliedLast, .alphaOnly:
      return true
    case .none, .noneSkipFirst, .noneSkipLast:
      return false
    @unknown default:
      return false
    }
  }

  private static func normalizedCGImage(from image: UIImage) -> CGImage? {
    if image.imageOrientation == .up, let cgImage = image.cgImage {
      return cgImage
    }
    let pixelWidth = max(1, Int((image.size.width * image.scale).rounded()))
    let pixelHeight = max(1, Int((image.size.height * image.scale).rounded()))
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1.0
    format.opaque = false
    let renderer = UIGraphicsImageRenderer(
      size: CGSize(width: pixelWidth, height: pixelHeight),
      format: format
    )
    let rendered = renderer.image { _ in
      image.draw(in: CGRect(x: 0, y: 0, width: pixelWidth, height: pixelHeight))
    }
    return rendered.cgImage
  }

  private static func flattenToOpaqueRGB(_ cgImage: CGImage) -> CGImage? {
    let width = cgImage.width
    let height = cgImage.height
    guard width > 0, height > 0 else { return nil }
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    guard let context = CGContext(
      data: nil,
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: 0,
      space: colorSpace,
      bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
    ) else {
      return nil
    }
    context.setFillColor(red: 0, green: 0, blue: 0, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    context.interpolationQuality = .high
    context.draw(cgImage, in: CGRect(x: 0, y: 0, width: width, height: height))
    return context.makeImage()
  }

  private static func resizeCGImage(_ cgImage: CGImage, maxDimension: Int, opaque: Bool) -> CGImage? {
    let width = cgImage.width
    let height = cgImage.height
    guard width > 0, height > 0 else { return nil }

    let longest = max(width, height)
    let scale = longest > maxDimension ? (Double(maxDimension) / Double(longest)) : 1.0
    let targetWidth = max(1, Int((Double(width) * scale).rounded()))
    let targetHeight = max(1, Int((Double(height) * scale).rounded()))

    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfo = opaque
      ? CGImageAlphaInfo.noneSkipLast.rawValue
      : CGImageAlphaInfo.premultipliedLast.rawValue

    guard let context = CGContext(
      data: nil,
      width: targetWidth,
      height: targetHeight,
      bitsPerComponent: 8,
      bytesPerRow: 0,
      space: colorSpace,
      bitmapInfo: bitmapInfo
    ) else {
      return nil
    }

    if opaque {
      context.setFillColor(red: 0, green: 0, blue: 0, alpha: 1)
      context.fill(CGRect(x: 0, y: 0, width: targetWidth, height: targetHeight))
    }

    context.interpolationQuality = .high
    context.draw(cgImage, in: CGRect(x: 0, y: 0, width: targetWidth, height: targetHeight))
    return context.makeImage()
  }

  private static func encodeCGImage(_ cgImage: CGImage, uti: String, quality: CGFloat?) -> Data? {
    let mutableData = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(
      mutableData as CFMutableData,
      uti as CFString,
      1,
      nil
    ) else {
      return nil
    }

    if let quality {
      let options: [CFString: Any] = [
        kCGImageDestinationLossyCompressionQuality: quality
      ]
      CGImageDestinationAddImage(destination, cgImage, options as CFDictionary)
    } else {
      CGImageDestinationAddImage(destination, cgImage, nil)
    }

    guard CGImageDestinationFinalize(destination) else {
      return nil
    }
    return mutableData as Data
  }
}
