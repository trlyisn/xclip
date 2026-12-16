import ExpoModulesCore
import Foundation
import UIKit
import UniformTypeIdentifiers

public class NativePasteButtonView: ExpoView {
  let onPaste = EventDispatcher()
  let onPasteError = EventDispatcher()

  private var accentColorHex: String = "#3B82F6"
  private var foregroundColorHex: String = "#FFFFFF"
  private var displayModeRaw: String = "iconAndLabel"
  private var cornerStyleRaw: String = "capsule"
  private var maxBytes: Int = NativeCrypto.defaultMaxImageBytes
  private var maxDimension: Int = NativeCrypto.defaultMaxImageDimension
  private var thumbMaxDimension: Int = NativeCrypto.defaultThumbMaxDimension

  private var pasteControl: UIPasteControl?
  private var pasteControlConstraints: [NSLayoutConstraint] = []

  private static let acceptedTypeIdentifiers: [String] = [
    UTType.image.identifier,
    UTType.png.identifier,
    UTType.jpeg.identifier,
    UTType.heic.identifier,
    UTType.url.identifier,
    UTType.utf8PlainText.identifier,
    UTType.plainText.identifier
  ]

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    alpha = 1.0
    clipsToBounds = false
    backgroundColor = .clear
    isUserInteractionEnabled = true

    pasteConfiguration = UIPasteConfiguration(
      acceptableTypeIdentifiers: Self.acceptedTypeIdentifiers
    )

    rebuildPasteControl()
  }

  // MARK: - Prop Setters

  func setAccentColor(_ value: String?) {
    let next = value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "#3B82F6"
    guard !next.isEmpty, next != accentColorHex else { return }
    accentColorHex = next
    rebuildPasteControl()
  }

  func setForegroundColor(_ value: String?) {
    let next = value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "#FFFFFF"
    guard !next.isEmpty, next != foregroundColorHex else { return }
    foregroundColorHex = next
    rebuildPasteControl()
  }

  func setDisplayMode(_ value: String?) {
    let next = value ?? "iconAndLabel"
    guard next != displayModeRaw else { return }
    displayModeRaw = next
    rebuildPasteControl()
  }

  func setCornerStyle(_ value: String?) {
    let next = value ?? "capsule"
    guard next != cornerStyleRaw else { return }
    cornerStyleRaw = next
    rebuildPasteControl()
  }

  func setMaxBytes(_ value: Int?) {
    if let value, value > 0 {
      maxBytes = value
    } else {
      maxBytes = NativeCrypto.defaultMaxImageBytes
    }
  }

  func setMaxDimension(_ value: Int?) {
    if let value, value > 0 {
      maxDimension = value
    } else {
      maxDimension = NativeCrypto.defaultMaxImageDimension
    }
  }

  func setThumbMaxDimension(_ value: Int?) {
    if let value, value > 0 {
      thumbMaxDimension = value
    } else {
      thumbMaxDimension = NativeCrypto.defaultThumbMaxDimension
    }
  }

  // MARK: - UIPasteControl Setup

  private func rebuildPasteControl() {
    let build: () -> Void = { [weak self] in
      guard let self else { return }

      if !self.pasteControlConstraints.isEmpty {
        NSLayoutConstraint.deactivate(self.pasteControlConstraints)
        self.pasteControlConstraints.removeAll()
      }
      self.pasteControl?.removeFromSuperview()
      self.pasteControl = nil

      let config = UIPasteControl.Configuration()
      config.displayMode = Self.parseDisplayMode(self.displayModeRaw)
      config.cornerStyle = Self.parseCornerStyle(self.cornerStyleRaw)
      config.baseBackgroundColor = Self.color(fromHex: self.accentColorHex) ?? UIColor.systemBlue
      config.baseForegroundColor = Self.color(fromHex: self.foregroundColorHex) ?? UIColor.white

      let control = UIPasteControl(configuration: config)
      control.target = self
      control.alpha = 1.0
      control.clipsToBounds = false
      control.translatesAutoresizingMaskIntoConstraints = false

      self.alpha = 1.0
      self.clipsToBounds = false
      self.addSubview(control)

      let constraints = [
        control.topAnchor.constraint(equalTo: self.topAnchor),
        control.bottomAnchor.constraint(equalTo: self.bottomAnchor),
        control.leadingAnchor.constraint(equalTo: self.leadingAnchor),
        control.trailingAnchor.constraint(equalTo: self.trailingAnchor)
      ]
      NSLayoutConstraint.activate(constraints)

      self.pasteControl = control
      self.pasteControlConstraints = constraints
    }

    if Thread.isMainThread {
      build()
    } else {
      DispatchQueue.main.async(execute: build)
    }
  }

  // MARK: - UIPasteConfigurationSupporting

  public override func canPaste(_ itemProviders: [NSItemProvider]) -> Bool {
    if super.canPaste(itemProviders) {
      return true
    }
    return itemProviders.contains { provider in
      Self.preferredImageTypeIdentifier(for: provider) != nil
        || provider.canLoadObject(ofClass: UIImage.self)
        || provider.hasItemConformingToTypeIdentifier(UTType.url.identifier)
        || provider.canLoadObject(ofClass: NSURL.self)
        || provider.hasItemConformingToTypeIdentifier(UTType.utf8PlainText.identifier)
        || provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier)
        || provider.canLoadObject(ofClass: NSString.self)
    }
  }

  public override func paste(itemProviders: [NSItemProvider]) {
    guard !itemProviders.isEmpty else {
      emitError("Clipboard is empty.")
      return
    }

    let limitBytes = maxBytes
    let limitDim = maxDimension
    let thumbDim = thumbMaxDimension

    // 1. Prefer image providers when present.
    if let imageProvider = itemProviders.first(where: {
      Self.preferredImageTypeIdentifier(for: $0) != nil || $0.canLoadObject(ofClass: UIImage.self)
    }) {
      handleImageProvider(
        imageProvider,
        maxBytes: limitBytes,
        maxDimension: limitDim,
        thumbMaxDimension: thumbDim
      )
      return
    }

    // 2. Otherwise extract URL or plain text.
    if let textProvider = itemProviders.first(where: {
      $0.hasItemConformingToTypeIdentifier(UTType.url.identifier)
        || $0.canLoadObject(ofClass: NSURL.self)
        || $0.hasItemConformingToTypeIdentifier(UTType.utf8PlainText.identifier)
        || $0.hasItemConformingToTypeIdentifier(UTType.plainText.identifier)
        || $0.canLoadObject(ofClass: NSString.self)
    }) {
      handleTextOrUrlProvider(textProvider)
      return
    }

    emitError("Clipboard does not contain supported text, URL, or image content.")
  }

  // MARK: - Image & Text Extraction

  private func handleImageProvider(
    _ provider: NSItemProvider,
    maxBytes: Int,
    maxDimension: Int,
    thumbMaxDimension: Int
  ) {
    if let typeId = Self.preferredImageTypeIdentifier(for: provider) {
      provider.loadDataRepresentation(forTypeIdentifier: typeId) { [weak self] data, error in
        if let data, !data.isEmpty {
          DispatchQueue.global(qos: .userInitiated).async {
            do {
              let prepared = try NativeCrypto.prepareImage(
                fromData: data,
                maxBytes: maxBytes,
                maxDimension: maxDimension,
                thumbMaxDimension: thumbMaxDimension
              )
              DispatchQueue.main.async {
                self?.emitImage(prepared)
              }
            } catch {
              let message = error.localizedDescription
              DispatchQueue.main.async {
                self?.emitError(message)
              }
            }
          }
          return
        }

        let fallbackMessage = error?.localizedDescription ?? "Failed to read image from clipboard."
        DispatchQueue.main.async {
          guard let self else { return }
          if provider.canLoadObject(ofClass: UIImage.self) {
            self.loadUIImageFallback(
              provider,
              maxBytes: maxBytes,
              maxDimension: maxDimension,
              thumbMaxDimension: thumbMaxDimension
            )
          } else {
            self.emitError(fallbackMessage)
          }
        }
      }
      return
    }

    loadUIImageFallback(
      provider,
      maxBytes: maxBytes,
      maxDimension: maxDimension,
      thumbMaxDimension: thumbMaxDimension
    )
  }

  private func loadUIImageFallback(
    _ provider: NSItemProvider,
    maxBytes: Int,
    maxDimension: Int,
    thumbMaxDimension: Int
  ) {
    _ = provider.loadObject(ofClass: UIImage.self) { [weak self] object, error in
      guard let image = object as? UIImage else {
        let message = error?.localizedDescription ?? "Failed to decode clipboard image."
        DispatchQueue.main.async {
          self?.emitError(message)
        }
        return
      }
      DispatchQueue.global(qos: .userInitiated).async {
        do {
          let prepared = try NativeCrypto.prepareImage(
            fromUIImage: image,
            maxBytes: maxBytes,
            maxDimension: maxDimension,
            thumbMaxDimension: thumbMaxDimension
          )
          DispatchQueue.main.async {
            self?.emitImage(prepared)
          }
        } catch {
          let message = error.localizedDescription
          DispatchQueue.main.async {
            self?.emitError(message)
          }
        }
      }
    }
  }

  private func handleTextOrUrlProvider(_ provider: NSItemProvider) {
    if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier)
      || provider.canLoadObject(ofClass: NSURL.self)
    {
      _ = provider.loadObject(ofClass: NSURL.self) { [weak self] object, _ in
        let urlString = (object as? NSURL)?.absoluteString
        DispatchQueue.main.async {
          guard let self else { return }
          if let urlString, !urlString.isEmpty {
            self.emitText(urlString)
          } else {
            self.loadPlainText(from: provider)
          }
        }
      }
      return
    }

    loadPlainText(from: provider)
  }

  private func loadPlainText(from provider: NSItemProvider) {
    if provider.canLoadObject(ofClass: NSString.self) {
      _ = provider.loadObject(ofClass: NSString.self) { [weak self] object, error in
        let text = (object as? NSString) as String?
        DispatchQueue.main.async {
          guard let self else { return }
          if let text, !text.isEmpty {
            self.emitText(text)
          } else {
            self.loadPlainTextDataFallback(from: provider, priorError: error)
          }
        }
      }
      return
    }

    loadPlainTextDataFallback(from: provider, priorError: nil)
  }

  private func loadPlainTextDataFallback(from provider: NSItemProvider, priorError: Error?) {
    let typeId: String
    if provider.hasItemConformingToTypeIdentifier(UTType.utf8PlainText.identifier) {
      typeId = UTType.utf8PlainText.identifier
    } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
      typeId = UTType.plainText.identifier
    } else {
      emitError(priorError?.localizedDescription ?? "Clipboard text is empty.")
      return
    }

    let priorMessage = priorError?.localizedDescription
    provider.loadDataRepresentation(forTypeIdentifier: typeId) { [weak self] data, error in
      let text = data.flatMap { String(data: $0, encoding: .utf8) }
      let errorMessage = error?.localizedDescription ?? priorMessage ?? "Clipboard text is empty."
      DispatchQueue.main.async {
        guard let self else { return }
        if let text, !text.isEmpty {
          self.emitText(text)
        } else {
          self.emitError(errorMessage)
        }
      }
    }
  }

  // MARK: - Event Dispatchers (Main Thread)

  private func emitImage(_ prepared: PreparedImageResult) {
    var payload = prepared.toDictionary()
    payload["kind"] = "image"
    onPaste(payload)
  }

  private func emitText(_ text: String) {
    onPaste([
      "kind": "text",
      "text": text
    ])
  }

  private func emitError(_ message: String) {
    onPasteError([
      "message": message
    ])
  }

  // MARK: - Helpers

  private static func preferredImageTypeIdentifier(for provider: NSItemProvider) -> String? {
    let ordered: [UTType] = [.png, .heic, .jpeg, .image]
    for type in ordered {
      if provider.hasItemConformingToTypeIdentifier(type.identifier) {
        return type.identifier
      }
    }
    return nil
  }

  private static func parseDisplayMode(_ raw: String) -> UIPasteControl.DisplayMode {
    switch raw {
    case "iconOnly":
      return .iconOnly
    case "labelOnly":
      return .labelOnly
    default:
      return .iconAndLabel
    }
  }

  private static func parseCornerStyle(_ raw: String) -> UIButton.Configuration.CornerStyle {
    switch raw {
    case "dynamic":
      return .dynamic
    case "small":
      return .small
    case "medium":
      return .medium
    case "large":
      return .large
    default:
      return .capsule
    }
  }

  private static func color(fromHex raw: String) -> UIColor? {
    var cleaned = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if cleaned.hasPrefix("#") {
      cleaned.removeFirst()
    }

    let expanded: String
    if cleaned.count == 3 {
      expanded = cleaned.map { "\($0)\($0)" }.joined()
    } else if cleaned.count == 6 || cleaned.count == 8 {
      expanded = cleaned
    } else {
      return nil
    }

    guard let value = UInt64(expanded, radix: 16) else {
      return nil
    }

    if expanded.count == 6 {
      let r = CGFloat((value & 0xFF0000) >> 16) / 255.0
      let g = CGFloat((value & 0x00FF00) >> 8) / 255.0
      let b = CGFloat(value & 0x0000FF) / 255.0
      return UIColor(red: r, green: g, blue: b, alpha: 1.0)
    } else {
      let r = CGFloat((value & 0xFF000000) >> 24) / 255.0
      let g = CGFloat((value & 0x00FF0000) >> 16) / 255.0
      let b = CGFloat((value & 0x0000FF00) >> 8) / 255.0
      let a = CGFloat(value & 0x000000FF) / 255.0
      return UIColor(red: r, green: g, blue: b, alpha: a)
    }
  }
}
