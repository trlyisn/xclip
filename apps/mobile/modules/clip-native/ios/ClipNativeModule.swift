import ExpoModulesCore
import Foundation

public class ClipNativeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ClipNative")

    AsyncFunction("deriveVaultKeys") { (vaultKeyB64: String) throws -> [String: String] in
      return try NativeCrypto.deriveVaultKeys(vaultKeyB64: vaultKeyB64)
    }

    AsyncFunction("encryptText") { (encKeyB64: String, plaintext: String, aad: String) throws -> String in
      return try NativeCrypto.encryptText(
        encKeyB64: encKeyB64,
        plaintext: plaintext,
        aad: aad
      )
    }

    AsyncFunction("decryptText") { (encKeyB64: String, envelope: String, aad: String) throws -> String in
      return try NativeCrypto.decryptText(
        encKeyB64: encKeyB64,
        envelope: envelope,
        aad: aad
      )
    }

    AsyncFunction("encryptFile") { (encKeyB64: String, inputUri: String, outputUri: String, aad: String) throws -> [String: Int] in
      return try NativeCrypto.encryptFile(
        encKeyB64: encKeyB64,
        inputUri: inputUri,
        outputUri: outputUri,
        aad: aad
      )
    }

    AsyncFunction("decryptFile") { (encKeyB64: String, inputUri: String, outputUri: String, aad: String) throws -> [String: Int] in
      return try NativeCrypto.decryptFile(
        encKeyB64: encKeyB64,
        inputUri: inputUri,
        outputUri: outputUri,
        aad: aad
      )
    }

    AsyncFunction("hmacDedup") { (dedupKeyB64: String, normalizedText: String) throws -> String in
      return try NativeCrypto.hmacDedup(
        dedupKeyB64: dedupKeyB64,
        normalizedText: normalizedText
      )
    }

    AsyncFunction("pbkdf2PairingDerive") { (pin: String, saltB64: String, iterations: Int) throws -> [String: String] in
      return try NativeCrypto.pbkdf2PairingDerive(
        pin: pin,
        saltB64: saltB64,
        iterations: iterations
      )
    }

    AsyncFunction("prepareImageFromFile") { (inputUri: String, maxBytes: Int, maxDimension: Int, thumbMaxDimension: Int) throws -> [String: Any] in
      let prepared = try NativeCrypto.prepareImageFromFile(
        inputUri: inputUri,
        maxBytes: maxBytes,
        maxDimension: maxDimension,
        thumbMaxDimension: thumbMaxDimension
      )
      return prepared.toDictionary()
    }

    AsyncFunction("copyImageFromFile") { (fileUri: String) -> Bool in
      return NativeCrypto.copyImageFromFile(fileUri: fileUri)
    }

    AsyncFunction("randomBytesB64") { (count: Int) throws -> String in
      return try NativeCrypto.randomBytesB64(count: count)
    }

    AsyncFunction("setPrivacyShieldEnabled") { (enabled: Bool) in
      AppSwitcherShieldSubscriber.setEnabled(enabled)
    }

    View(NativePasteButtonView.self) {
      Events("onPaste", "onPasteError")

      Prop("accentColor") { (view: NativePasteButtonView, value: String?) in
        view.setAccentColor(value)
      }

      Prop("foregroundColor") { (view: NativePasteButtonView, value: String?) in
        view.setForegroundColor(value)
      }

      Prop("displayMode") { (view: NativePasteButtonView, value: String?) in
        view.setDisplayMode(value)
      }

      Prop("cornerStyle") { (view: NativePasteButtonView, value: String?) in
        view.setCornerStyle(value)
      }

      Prop("maxBytes") { (view: NativePasteButtonView, value: Int?) in
        view.setMaxBytes(value)
      }

      Prop("maxDimension") { (view: NativePasteButtonView, value: Int?) in
        view.setMaxDimension(value)
      }

      Prop("thumbMaxDimension") { (view: NativePasteButtonView, value: Int?) in
        view.setThumbMaxDimension(value)
      }
    }

    View(NativeQrScannerView.self) {
      Events("onCodeScanned", "onPermissionDenied")

      Prop("active") { (view: NativeQrScannerView, value: Bool?) in
        view.setActive(value ?? true)
      }
    }
  }
}
