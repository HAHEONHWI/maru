#import <AppKit/AppKit.h>
#include <cstring>
#include <node_api.h>

static bool attachWindowGlass(void *pointer) {
#if __has_include(<AppKit/NSGlassEffectView.h>)
  if (@available(macOS 26.0, *)) {
    NSView *view = (__bridge NSView *)pointer;
    if (!view.window) return false;

    NSGlassEffectView *glass = [[NSGlassEffectView alloc] initWithFrame:view.bounds];
    glass.style = NSGlassEffectViewStyleRegular;
    glass.cornerRadius = 18;
    glass.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    [glass setAccessibilityElement:NO];
    [view addSubview:glass positioned:NSWindowBelow relativeTo:nil];
    return true;
  }
#endif
  return false;
}

static napi_value installWindowGlass(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value handle;
  void *bytes = nullptr;
  size_t size = 0;
  if (napi_get_cb_info(env, info, &argc, &handle, nullptr, nullptr) != napi_ok || argc != 1 ||
      !NSThread.isMainThread || napi_get_buffer_info(env, handle, &bytes, &size) != napi_ok ||
      size != sizeof(void *)) {
    napi_throw_type_error(env, nullptr, "Expected the native window handle on the main thread");
    return nullptr;
  }

  void *pointer = nullptr;
  std::memcpy(&pointer, bytes, size);
  napi_value result;
  napi_get_boolean(env, attachWindowGlass(pointer), &result);
  return result;
}

static napi_value init(napi_env env, napi_value exports) {
  napi_property_descriptor method = {
      "installWindowGlass", nullptr, installWindowGlass, nullptr, nullptr, nullptr, napi_default, nullptr};
  napi_define_properties(env, exports, 1, &method);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
