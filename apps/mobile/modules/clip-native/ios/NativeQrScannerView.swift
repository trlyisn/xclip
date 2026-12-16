import AVFoundation
import ExpoModulesCore
import Foundation
import UIKit

/// Non-UIView, non-@MainActor controller that owns `AVCaptureSession` and
/// receives `AVCaptureMetadataOutputObjectsDelegate` callbacks on `sessionQueue`,
/// avoiding Swift/Xcode 16+ MainActor executor assertions (`_dispatch_assert_queue_fail`)
/// when metadata callbacks fire off the main thread.
private final class QrScannerSessionController: NSObject, AVCaptureMetadataOutputObjectsDelegate {
  let captureSession = AVCaptureSession()

  private let sessionQueue = DispatchQueue(
    label: "lol.xclip.clipNative.qrScanner",
    qos: .userInitiated
  )

  // Accessed strictly on `sessionQueue`.
  private var isConfigured = false
  private var isActive = true
  private var isAttachedToWindow = false
  private var permissionDeniedEmitted = false
  private var lastScannedAt: TimeInterval = 0
  private let debounceInterval: TimeInterval = 1.5

  private var onCodeScanned: ((String) -> Void)?
  private var onPermissionDenied: ((String) -> Void)?
  private var onSessionStarted: (() -> Void)?

  deinit {
    stop()
  }

  func setCallbacks(
    onCodeScanned: @escaping (String) -> Void,
    onPermissionDenied: @escaping (String) -> Void,
    onSessionStarted: @escaping () -> Void
  ) {
    sessionQueue.async { [weak self] in
      guard let self else { return }
      self.onCodeScanned = onCodeScanned
      self.onPermissionDenied = onPermissionDenied
      self.onSessionStarted = onSessionStarted
    }
  }

  func setAttachedToWindow(_ attached: Bool) {
    sessionQueue.async { [weak self] in
      guard let self else { return }
      self.isAttachedToWindow = attached
      self.reconcileSessionStateLocked()
    }
  }

  func setActive(_ active: Bool) {
    sessionQueue.async { [weak self] in
      guard let self else { return }
      self.isActive = active
      if !active {
        self.lastScannedAt = 0
      }
      self.reconcileSessionStateLocked()
    }
  }

  func stop() {
    let session = captureSession
    sessionQueue.async {
      if session.isRunning {
        session.stopRunning()
      }
    }
  }

  // MARK: - Session Management (sessionQueue only)

  private func reconcileSessionStateLocked() {
    guard isActive && isAttachedToWindow else {
      if captureSession.isRunning {
        captureSession.stopRunning()
      }
      return
    }

    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized:
      permissionDeniedEmitted = false
      startSessionIfReadyLocked()

    case .notDetermined:
      AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
        guard let self else { return }
        self.sessionQueue.async {
          if granted {
            self.permissionDeniedEmitted = false
            self.reconcileSessionStateLocked()
          } else {
            self.emitPermissionDeniedLocked(status: "denied")
          }
        }
      }

    case .denied:
      emitPermissionDeniedLocked(status: "denied")

    case .restricted:
      emitPermissionDeniedLocked(status: "restricted")

    @unknown default:
      emitPermissionDeniedLocked(status: "denied")
    }
  }

  private func startSessionIfReadyLocked() {
    if !isConfigured {
      guard configureSessionLocked() else {
        emitPermissionDeniedLocked(status: "unavailable")
        return
      }
      isConfigured = true
    }

    guard isActive && isAttachedToWindow else {
      return
    }

    if !captureSession.isRunning {
      captureSession.startRunning()
      let callback = onSessionStarted
      DispatchQueue.main.async {
        callback?()
      }
    }
  }

  private func configureSessionLocked() -> Bool {
    captureSession.beginConfiguration()
    defer { captureSession.commitConfiguration() }

    guard let videoDevice = AVCaptureDevice.default(for: .video) else {
      return false
    }

    guard let videoInput = try? AVCaptureDeviceInput(device: videoDevice),
          captureSession.canAddInput(videoInput)
    else {
      return false
    }
    captureSession.addInput(videoInput)

    let metadataOutput = AVCaptureMetadataOutput()
    guard captureSession.canAddOutput(metadataOutput) else {
      return false
    }
    captureSession.addOutput(metadataOutput)
    metadataOutput.setMetadataObjectsDelegate(self, queue: sessionQueue)

    if metadataOutput.availableMetadataObjectTypes.contains(.qr) {
      metadataOutput.metadataObjectTypes = [.qr]
    }

    return true
  }

  private func emitPermissionDeniedLocked(status: String) {
    guard !permissionDeniedEmitted else { return }
    permissionDeniedEmitted = true
    let callback = onPermissionDenied
    DispatchQueue.main.async {
      callback?(status)
    }
  }

  // MARK: - AVCaptureMetadataOutputObjectsDelegate (sessionQueue)

  func metadataOutput(
    _ output: AVCaptureMetadataOutput,
    didOutput metadataObjects: [AVMetadataObject],
    from connection: AVCaptureConnection
  ) {
    guard isActive && isAttachedToWindow else {
      return
    }

    guard let qrObject = metadataObjects.first(where: { $0.type == .qr }) as? AVMetadataMachineReadableCodeObject,
          let data = qrObject.stringValue,
          !data.isEmpty
    else {
      return
    }

    let now = ProcessInfo.processInfo.systemUptime
    guard now - lastScannedAt >= debounceInterval else {
      return
    }
    lastScannedAt = now

    let callback = onCodeScanned
    DispatchQueue.main.async {
      callback?(data)
    }
  }
}

public class NativeQrScannerView: ExpoView {
  let onCodeScanned = EventDispatcher()
  let onPermissionDenied = EventDispatcher()

  private let controller = QrScannerSessionController()
  private let previewLayer: AVCaptureVideoPreviewLayer

  public required init(appContext: AppContext? = nil) {
    self.previewLayer = AVCaptureVideoPreviewLayer(session: controller.captureSession)
    super.init(appContext: appContext)

    backgroundColor = .black
    clipsToBounds = true
    previewLayer.videoGravity = .resizeAspectFill
    layer.addSublayer(previewLayer)

    controller.setCallbacks(
      onCodeScanned: { [weak self] data in
        self?.onCodeScanned(["data": data])
      },
      onPermissionDenied: { [weak self] status in
        self?.onPermissionDenied(["status": status])
      },
      onSessionStarted: { [weak self] in
        self?.updatePreviewOrientation()
      }
    )
  }

  deinit {
    controller.stop()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    previewLayer.frame = bounds
    updatePreviewOrientation()
    CATransaction.commit()
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    let attached = (window != nil)
    if attached {
      updatePreviewOrientation()
    }
    controller.setAttachedToWindow(attached)
  }

  func setActive(_ active: Bool) {
    controller.setActive(active)
  }

  // MARK: - Preview Orientation (Main Thread)

  private func updatePreviewOrientation() {
    guard let connection = previewLayer.connection else {
      return
    }
    let interfaceOrientation = window?.windowScene?.interfaceOrientation ?? .portrait

    if #available(iOS 17.0, *) {
      let angle: CGFloat
      switch interfaceOrientation {
      case .portrait:
        angle = 90
      case .portraitUpsideDown:
        angle = 270
      case .landscapeLeft:
        angle = 180
      case .landscapeRight:
        angle = 0
      default:
        angle = 90
      }
      if connection.isVideoRotationAngleSupported(angle) {
        connection.videoRotationAngle = angle
      }
    } else if connection.isVideoOrientationSupported {
      switch interfaceOrientation {
      case .portrait:
        connection.videoOrientation = .portrait
      case .portraitUpsideDown:
        connection.videoOrientation = .portraitUpsideDown
      case .landscapeLeft:
        connection.videoOrientation = .landscapeLeft
      case .landscapeRight:
        connection.videoOrientation = .landscapeRight
      default:
        connection.videoOrientation = .portrait
      }
    }
  }
}
