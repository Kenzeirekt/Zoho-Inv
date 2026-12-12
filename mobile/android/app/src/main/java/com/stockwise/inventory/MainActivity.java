package com.stockwise.inventory;

import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    public static final class StockwiseBuildInfoBridge {
        @JavascriptInterface
        public boolean isDebugBuild() {
            return BuildConfig.DEBUG;
        }

        @JavascriptInterface
        public String getBuildType() {
            return BuildConfig.BUILD_TYPE;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebSettings settings = this.bridge.getWebView().getSettings();
            if (BuildConfig.DEBUG) {
                // Debug APK only: allow https://localhost Capacitor shell to fetch http://<LAN-IP>:3000
                settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            }
            this.bridge
                .getWebView()
                .addJavascriptInterface(new StockwiseBuildInfoBridge(), "StockwiseAndroidBuild");
        }
    }
}
