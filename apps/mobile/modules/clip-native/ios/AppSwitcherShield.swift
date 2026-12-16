import ExpoModulesCore
import Foundation
import UIKit

public class AppSwitcherShieldSubscriber: ExpoAppDelegateSubscriber {
  public static let defaultsKey = "xclip.privacyShieldEnabled"
  private static let shieldTag = 0x5843_4C50

  private var observerTokens: [NSObjectProtocol] = []

  deinit {
    for token in observerTokens {
      NotificationCenter.default.removeObserver(token)
    }
    observerTokens.removeAll()
  }

  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    guard observerTokens.isEmpty else {
      return true
    }

    let center = NotificationCenter.default

    observerTokens.append(
      center.addObserver(
        forName: UIScene.willDeactivateNotification,
        object: nil,
        queue: .main
      ) { _ in
        AppSwitcherShieldSubscriber.showShieldIfEnabled()
      }
    )

    observerTokens.append(
      center.addObserver(
        forName: UIScene.didActivateNotification,
        object: nil,
        queue: .main
      ) { _ in
        AppSwitcherShieldSubscriber.hideShield(animated: true)
      }
    )

    observerTokens.append(
      center.addObserver(
        forName: UIApplication.willResignActiveNotification,
        object: nil,
        queue: .main
      ) { _ in
        AppSwitcherShieldSubscriber.showShieldIfEnabled()
      }
    )

    observerTokens.append(
      center.addObserver(
        forName: UIApplication.didBecomeActiveNotification,
        object: nil,
        queue: .main
      ) { _ in
        AppSwitcherShieldSubscriber.hideShield(animated: true)
      }
    )

    return true
  }

  public static func setEnabled(_ enabled: Bool) {
    UserDefaults.standard.set(enabled, forKey: defaultsKey)
    if !enabled {
      hideShield(animated: false)
    }
  }

  public static func showShieldIfEnabled() {
    let apply: () -> Void = {
      guard UserDefaults.standard.bool(forKey: defaultsKey) else {
        return
      }
      for window in activeSceneWindows() where !window.isHidden {
        if let existing = window.viewWithTag(shieldTag) {
          existing.layer.removeAllAnimations()
          existing.frame = window.bounds
          existing.alpha = 1.0
          window.bringSubviewToFront(existing)
          continue
        }

        let blurView = UIVisualEffectView(effect: UIBlurEffect(style: .systemUltraThinMaterialDark))
        blurView.tag = shieldTag
        blurView.frame = window.bounds
        blurView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        blurView.isUserInteractionEnabled = false
        blurView.alpha = 1.0
        window.addSubview(blurView)
        window.bringSubviewToFront(blurView)
      }
    }

    if Thread.isMainThread {
      apply()
    } else {
      DispatchQueue.main.async(execute: apply)
    }
  }

  public static func hideShield(animated: Bool) {
    let remove: () -> Void = {
      for window in activeSceneWindows() {
        guard let blurView = window.viewWithTag(shieldTag) else {
          continue
        }
        if animated {
          // If a fade-out is already in flight (model alpha == 0), let it finish smoothly.
          if blurView.alpha == 0.0 {
            continue
          }
          blurView.layer.removeAllAnimations()
          UIView.animate(
            withDuration: 0.18,
            delay: 0,
            options: [.beginFromCurrentState, .curveEaseOut],
            animations: {
              blurView.alpha = 0.0
            },
            completion: { finished in
              if finished && blurView.alpha == 0.0 {
                blurView.removeFromSuperview()
              }
            }
          )
        } else {
          blurView.layer.removeAllAnimations()
          blurView.removeFromSuperview()
        }
      }
    }

    if Thread.isMainThread {
      remove()
    } else {
      DispatchQueue.main.async(execute: remove)
    }
  }

  private static func activeSceneWindows() -> [UIWindow] {
    UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
  }
}
