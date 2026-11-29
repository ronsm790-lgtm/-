package com.almuntadhar.schoolportal;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Message;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.RelativeLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends Activity {

    private static final String PORTAL_URL =
            "https://ais-pre-sllz3uflusvyqnwctiexp3-555891558152.europe-west2.run.app";
    private static final int FILE_CHOOSER_REQUEST_CODE = 1001;
    private static final int CAMERA_PERMISSION_REQUEST_CODE = 1002;
    private static final Pattern UTF8_FILENAME_PATTERN =
            Pattern.compile("filename\\*\\s*=\\s*(?:UTF-8|utf-8)''([^;\\r\\n]+)");
    private static final Pattern QUOTED_FILENAME_PATTERN =
            Pattern.compile("filename\\s*=\\s*\"([^\"]+)\"|filename\\s*=\\s*([^;\\s\\r\\n]+)");

    private WebView webView;
    private ProgressBar progressBar;
    private LinearLayout errorOverlay;
    private ValueCallback<Uri[]> filePathCallback;
    private PermissionRequest pendingPermissionRequest;
    private AlertDialog popupDialog;
    private DownloadBridge downloadBridge;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        RelativeLayout root = new RelativeLayout(this);
        root.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        root.setBackgroundColor(Color.parseColor("#F8FAFC"));

        webView = new WebView(this);
        webView.setLayoutParams(new RelativeLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        configureWebViewSettings(webView.getSettings());

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        downloadBridge = new DownloadBridge();
        webView.addJavascriptInterface(downloadBridge, "AndroidDownloadBridge");

        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        RelativeLayout.LayoutParams progressParams = new RelativeLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 10
        );
        progressParams.addRule(RelativeLayout.ALIGN_PARENT_TOP);
        progressBar.setLayoutParams(progressParams);
        progressBar.setMax(100);
        progressBar.setVisibility(View.GONE);

        errorOverlay = buildErrorOverlay();

        root.addView(webView);
        root.addView(progressBar);
        root.addView(errorOverlay);
        setContentView(root);

        setupWebViewClients();
        webView.loadUrl(PORTAL_URL);
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebViewSettings(WebSettings settings) {
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setSupportMultipleWindows(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        // Strip '; wv' marker so Google Sign-In/OAuth and web APIs do not block the portal WebView
        String ua = settings.getUserAgentString();
        if (ua != null) {
            settings.setUserAgentString(ua.replace("; wv", ""));
        }
    }

    private LinearLayout buildErrorOverlay() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setGravity(Gravity.CENTER);
        layout.setBackgroundColor(Color.parseColor("#F8FAFC"));
        layout.setPadding(64, 64, 64, 64);
        layout.setVisibility(View.GONE);
        layout.setLayoutParams(new RelativeLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        TextView title = new TextView(this);
        title.setText("إعدادية المنتظر للبنين");
        title.setTextSize(22);
        title.setTextColor(Color.parseColor("#0B1F3A"));
        title.setGravity(Gravity.CENTER);

        TextView msg = new TextView(this);
        msg.setText("تعذر الاتصال ببوابة النتائج المدرسية. يرجى التحقق من اتصال الإنترنت ثم إعادة المحاولة.");
        msg.setTextSize(15);
        msg.setTextColor(Color.parseColor("#475569"));
        msg.setGravity(Gravity.CENTER);
        msg.setPadding(0, 24, 0, 40);

        Button retry = new Button(this);
        retry.setText("إعادة المحاولة");
        retry.setTextColor(Color.WHITE);
        retry.setBackgroundColor(Color.parseColor("#0B1F3A"));
        retry.setPadding(48, 24, 48, 24);
        retry.setOnClickListener(v -> {
            errorOverlay.setVisibility(View.GONE);
            webView.reload();
        });

        layout.addView(title);
        layout.addView(msg);
        layout.addView(retry);
        return layout;
    }

    private String sanitizeFilename(String rawName, String mimetype) {
        String cleaned = rawName == null ? "" : rawName
                .replaceAll("[\\\\/:*?\"<>|\\r\\n]+", "-")
                .replaceAll("\\s+", " ")
                .trim();
        String baseWithoutExt = cleaned.replaceFirst("\\.[^.]+$", "");
        if (cleaned.isEmpty() || baseWithoutExt.matches("^[_\\-.\\s]+$")) {
            cleaned = "ملف-إعدادية-المنتظر" + inferExtensionFromMime(mimetype);
        }
        return cleaned;
    }

    private String inferExtensionFromMime(String mimetype) {
        if (mimetype == null) return ".bin";
        String m = mimetype.toLowerCase();
        if (m.contains("png")) return ".png";
        if (m.contains("jpeg") || m.contains("jpg")) return ".jpg";
        if (m.contains("pdf")) return ".pdf";
        if (m.contains("wordprocessingml") || m.contains("msword")) return ".docx";
        if (m.contains("spreadsheetml") || m.contains("excel")) return ".xlsx";
        if (m.contains("json")) return ".json";
        if (m.contains("android.package-archive")) return ".apk";
        return ".bin";
    }

    private String extractFilenameFromContentDisposition(String url, String contentDisposition, String mimetype) {
        if (contentDisposition != null && !contentDisposition.isEmpty()) {
            Matcher utf8Matcher = UTF8_FILENAME_PATTERN.matcher(contentDisposition);
            if (utf8Matcher.find()) {
                try {
                    String decoded = URLDecoder.decode(utf8Matcher.group(1), StandardCharsets.UTF_8.name());
                    if (decoded != null && !decoded.trim().isEmpty()) {
                        return sanitizeFilename(decoded, mimetype);
                    }
                } catch (Exception ignored) {
                }
            }
            Matcher quotedMatcher = QUOTED_FILENAME_PATTERN.matcher(contentDisposition);
            if (quotedMatcher.find()) {
                String candidate = quotedMatcher.group(1) != null ? quotedMatcher.group(1) : quotedMatcher.group(2);
                if (candidate != null && !candidate.replaceFirst("\\.[^.]+$", "").matches("^[_\\-.\\s]+$")) {
                    return sanitizeFilename(candidate, mimetype);
                }
            }
        }
        String guessed = URLUtil.guessFileName(url, contentDisposition, mimetype);
        return sanitizeFilename(guessed, mimetype);
    }

    private void setupWebViewClients() {
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
                if ("tel".equals(scheme) || "mailto".equals(scheme) || "whatsapp".equals(scheme) || "intent".equals(scheme)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception ignored) {
                    }
                    return true;
                }
                return false;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                CookieManager.getInstance().flush();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame()) {
                    errorOverlay.setVisibility(View.VISIBLE);
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (newProgress < 100) {
                    progressBar.setVisibility(View.VISIBLE);
                    progressBar.setProgress(newProgress);
                } else {
                    progressBar.setVisibility(View.GONE);
                }
            }

            @Override
            public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("تنبيه")
                        .setMessage(message)
                        .setPositiveButton("موافق", (d, w) -> result.confirm())
                        .setOnCancelListener(d -> result.cancel())
                        .show();
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("تأكيد")
                        .setMessage(message)
                        .setPositiveButton("نعم", (d, w) -> result.confirm())
                        .setNegativeButton("إلغاء", (d, w) -> result.cancel())
                        .setOnCancelListener(d -> result.cancel())
                        .show();
                return true;
            }

            @Override
            public boolean onShowFileChooser(
                    WebView webView,
                    ValueCallback<Uri[]> filePathCallback,
                    FileChooserParams fileChooserParams) {
                if (MainActivity.this.filePathCallback != null) {
                    MainActivity.this.filePathCallback.onReceiveValue(null);
                }
                MainActivity.this.filePathCallback = filePathCallback;
                try {
                    Intent intent = fileChooserParams.createIntent();
                    startActivityForResult(intent, FILE_CHOOSER_REQUEST_CODE);
                    return true;
                } catch (Exception e) {
                    MainActivity.this.filePathCallback = null;
                    return false;
                }
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> {
                    for (String res : request.getResources()) {
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                            if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                                request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                            } else {
                                pendingPermissionRequest = request;
                                requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA_PERMISSION_REQUEST_CODE);
                            }
                            return;
                        }
                    }
                    request.deny();
                });
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pendingPermissionRequest == request) {
                    pendingPermissionRequest = null;
                }
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                WebView childWebView = new WebView(MainActivity.this);
                configureWebViewSettings(childWebView.getSettings());
                CookieManager.getInstance().setAcceptThirdPartyCookies(childWebView, true);

                popupDialog = new AlertDialog.Builder(MainActivity.this)
                        .setView(childWebView)
                        .setNegativeButton("إغلاق", (d, w) -> {
                            childWebView.destroy();
                            d.dismiss();
                        })
                        .create();

                childWebView.setWebChromeClient(new WebChromeClient() {
                    @Override
                    public void onCloseWindow(WebView window) {
                        if (popupDialog != null && popupDialog.isShowing()) {
                            popupDialog.dismiss();
                        }
                        window.destroy();
                    }
                });

                childWebView.setWebViewClient(new WebViewClient());
                popupDialog.show();

                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(childWebView);
                resultMsg.sendToTarget();
                return true;
            }
        });

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
                String filename = extractFilenameFromContentDisposition(url, contentDisposition, mimetype);
                String effectiveMime = (mimetype != null && !mimetype.isEmpty()) ? mimetype : "application/octet-stream";

                if (url != null && url.startsWith("data:")) {
                    downloadBridge.saveBase64File(url, filename, effectiveMime);
                    return;
                }

                if (url != null && url.startsWith("blob:")) {
                    String js = "(function(){"
                            + "fetch(" + JSONObject.quote(url) + ").then(function(r){return r.blob();}).then(function(b){"
                            + "var rd=new FileReader();"
                            + "rd.onloadend=function(){AndroidDownloadBridge.saveBase64File(rd.result," + JSONObject.quote(filename) + "," + JSONObject.quote(effectiveMime) + ");};"
                            + "rd.readAsDataURL(b);"
                            + "});"
                            + "})();";
                    webView.evaluateJavascript(js, null);
                    return;
                }

                try {
                    DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                    req.setMimeType(effectiveMime);
                    String cookies = CookieManager.getInstance().getCookie(url);
                    if (cookies != null) req.addRequestHeader("Cookie", cookies);
                    if (userAgent != null) req.addRequestHeader("User-Agent", userAgent);
                    req.setTitle(filename);
                    req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename);
                    DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                    if (dm != null) {
                        dm.enqueue(req);
                        Toast.makeText(MainActivity.this, "جاري تنزيل الملف: " + filename, Toast.LENGTH_SHORT).show();
                    }
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "تعذر بدء التنزيل.", Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    public class DownloadBridge {
        @JavascriptInterface
        public void saveBase64File(String dataUrl, String filename, String mimeType) {
            try {
                int comma = dataUrl.indexOf(',');
                String base64 = comma >= 0 ? dataUrl.substring(comma + 1) : dataUrl;
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                String safeMime = (mimeType != null && !mimeType.isEmpty()) ? mimeType : "application/octet-stream";
                String safeName = sanitizeFilename(filename, safeMime);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    values.put(MediaStore.Downloads.MIME_TYPE, safeMime);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    values.put(MediaStore.Downloads.IS_PENDING, 1);

                    Uri itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (itemUri == null) {
                        throw new IllegalStateException("MediaStore insert returned null");
                    }
                    try (OutputStream os = resolver.openOutputStream(itemUri)) {
                        if (os == null) {
                            throw new IllegalStateException("MediaStore OutputStream is null");
                        }
                        os.write(bytes);
                    }
                    values.clear();
                    values.put(MediaStore.Downloads.IS_PENDING, 0);
                    resolver.update(itemUri, values, null, null);
                } else {
                    File downloads = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                    if (!downloads.exists()) {
                        downloads.mkdirs();
                    }
                    File out = new File(downloads, safeName);
                    try (FileOutputStream fos = new FileOutputStream(out)) {
                        fos.write(bytes);
                    }
                    MediaScannerConnection.scanFile(
                            MainActivity.this,
                            new String[]{out.getAbsolutePath()},
                            new String[]{safeMime},
                            null
                    );
                }

                runOnUiThread(() -> Toast.makeText(
                        MainActivity.this,
                        "تم حفظ الملف في التنزيلات: " + safeName,
                        Toast.LENGTH_LONG
                ).show());
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(
                        MainActivity.this,
                        "تعذر حفظ الملف على الجهاز.",
                        Toast.LENGTH_SHORT
                ).show());
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_REQUEST_CODE) {
            if (filePathCallback != null) {
                Uri[] results = null;
                if (resultCode == RESULT_OK && data != null) {
                    String dataStr = data.getDataString();
                    if (dataStr != null) {
                        results = new Uri[]{Uri.parse(dataStr)};
                    }
                }
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == CAMERA_PERMISSION_REQUEST_CODE && pendingPermissionRequest != null) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                pendingPermissionRequest.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            } else {
                pendingPermissionRequest.deny();
            }
            pendingPermissionRequest = null;
            return;
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
