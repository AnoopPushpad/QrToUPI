"use strict";

(() => {
  const MAX_FILE_BYTES = 15 * 1024 * 1024;
  const MAX_SCAN_DIM = 1500;
  const CROP_MAX_DIM = 1500;
  const ROT_MAX_DIM = 1500;

  const input = document.getElementById("qrInput");
  const browseButton = document.getElementById("browseButton");
  const pasteImageButton = document.getElementById("pasteImageButton");
  const clearFileButton = document.getElementById("clearFileButton");
  const canvas = document.getElementById("canvas");
  const ctx = canvas ? canvas.getContext("2d", { willReadFrequently: true }) : null;

  const uploadArea = document.getElementById("uploadArea");
  const fileInfo = document.getElementById("fileInfo");
  const fileName = document.getElementById("fileName");
  const fileSize = document.getElementById("fileSize");
  const message = document.getElementById("message");
  const results = document.getElementById("results");
  const resultsHeading = document.getElementById("resultsHeading");
  const statusBadge = document.getElementById("statusBadge");
  const nameFieldLabel = document.getElementById("nameFieldLabel");
  const extractedFieldLabel = document.getElementById("extractedFieldLabel");
  const nameText = document.getElementById("nameText");
  const upiText = document.getElementById("upiText");
  const payeeWarning = document.getElementById("payeeWarning");
  const verifyDetails = document.getElementById("verifyDetails");
  const extraMeta = document.getElementById("extraMeta");
  const rawDetails = document.getElementById("rawDetails");
  const rawQrBox = document.getElementById("rawQrBox");
  const avatar = document.getElementById("avatar");
  const copyButton = document.getElementById("copyButton");
  const copyLabel = document.getElementById("copyLabel");

  const toast = document.getElementById("toast");
  const toastText = document.getElementById("toastText");
  const toastClose = document.getElementById("toastClose");

  const reducedMotionQuery = window.matchMedia
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : null;

  const DEFAULT_SHARE_TITLE = "QR to UPI";
  const DEFAULT_SHARE_TEXT =
    "Copy a UPI ID from any QR screenshot in seconds, without uploading your image or hitting the ₹2,000 gallery limit.";
  const DEFAULT_SHARE_URL = "https://qrtoupi.vercel.app/";

  let extractedValue = "";
  let extractedName = "";
  let extractedUpi = { pa: "", am: "", cu: "INR", tn: "" };
  let imageURL = null;
  let activeImage = null;
  let copyTimer = null;
  let toastTimer = null;
  let scanRunId = 0;

  function scrollBehavior() {
    return reducedMotionQuery && reducedMotionQuery.matches ? "auto" : "smooth";
  }

  function showMessage(text, type = "info") {
    message.textContent = text;
    message.className = "message visible " + type;
  }

  function hideMessage() {
    message.textContent = "";
    message.className = "message";
  }

  function showToast(text, duration = 3500) {
    if (!toast || !toastText) return;
    clearTimeout(toastTimer);
    toastText.textContent = text;
    toast.classList.add("visible");
    toastTimer = setTimeout(hideToast, duration);
  }

  function hideToast() {
    if (!toast) return;
    clearTimeout(toastTimer);
    toast.classList.remove("visible");
  }

  async function copyTextWithFallback(value) {
    try {
      if (!navigator.clipboard || !window.isSecureContext) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      const textArea = document.createElement("textarea");
      textArea.value = value;
      textArea.setAttribute("readonly", "");
      textArea.style.position = "fixed";
      textArea.style.opacity = "0";
      document.body.appendChild(textArea);
      textArea.select();

      let copied = false;
      try {
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      }
      textArea.remove();
      return copied;
    }
  }

  function buildSharePayload(button) {
    const isResultShare =
      button.dataset.shareScope === "result" || Boolean(button.closest("#results"));

    if (isResultShare && extractedUpi.pa) {
      const lines = ["*UPI ID:* `" + extractedUpi.pa + "`"];
      if (extractedUpi.am) {
        const currency = (extractedUpi.cu || "INR").toUpperCase();
        const numeric = Number(extractedUpi.am);
        const displayNum = Number.isFinite(numeric)
          ? numeric.toString()
          : extractedUpi.am;
        const amountText =
          currency === "INR"
            ? "₹" + displayNum + " INR"
            : displayNum + " " + currency;
        lines.push("Amount: " + amountText);
      }
      if (extractedUpi.tn) {
        lines.push("Note: " + extractedUpi.tn);
      }
      lines.push("Verify the bank name in your app before paying.");
      lines.push("Tool : qrtoupi.vercel.app");

      return {
        title: DEFAULT_SHARE_TITLE,
        text: lines.join("\n"),
        url: DEFAULT_SHARE_URL,
        isResult: true
      };
    }

    return {
      title: button.dataset.shareTitle || DEFAULT_SHARE_TITLE,
      text: button.dataset.shareText || DEFAULT_SHARE_TEXT,
      url: button.dataset.shareUrl || DEFAULT_SHARE_URL,
      isResult: false
    };
  }

  async function shareTool(button) {
    const payload = buildSharePayload(button);

    if (typeof navigator.share === "function") {
      try {
        const shareData = payload.isResult
          ? { title: payload.title, text: payload.text }
          : { title: payload.title, text: payload.text, url: payload.url };
        await navigator.share(shareData);
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }

    const fallbackText = payload.isResult
      ? payload.text
      : payload.text + "\n" + payload.url;
    const copied = await copyTextWithFallback(fallbackText);
    if (copied) {
      const okMessage = "Share text copied. Paste it anywhere.";
      showToast(okMessage);
      if (message) {
        showMessage(okMessage, "success");
      }
    } else {
      const failMessage = "Could not copy automatically. Copy and share this text:\n" + fallbackText;
      showToast("Could not copy automatically. Copy the text shown.");
      if (message) {
        showMessage(failMessage, "error");
      }
    }
  }

  if (toastClose) {
    toastClose.addEventListener("click", hideToast);
  }

  document.querySelectorAll(".js-share-btn").forEach(button => {
    button.addEventListener("click", () => shareTool(button));
  });

  // Register offline service worker safely on http/https after load
  if ("serviceWorker" in navigator && /^https?:$/.test(window.location.protocol)) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // Ignore registration errors if unsupported or blocked
      });
    });
  }

  if (!input || !canvas || !ctx || !uploadArea) {
    return;
  }

  function cancelActiveImage() {
    if (activeImage) {
      activeImage.onload = null;
      activeImage.onerror = null;
      activeImage.src = "";
      activeImage = null;
    }
  }

  function clearImageURL() {
    cancelActiveImage();
    if (imageURL) {
      URL.revokeObjectURL(imageURL);
      imageURL = null;
    }
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(2) + " MB";
  }

  function isJsQRAvailable() {
    return typeof window.jsQR === "function";
  }

  function isBarcodeDetectorAvailable() {
    return typeof window.BarcodeDetector === "function";
  }

  function scanCanvasRegion(sx, sy, sw, sh, maxDim = MAX_SCAN_DIM, sourceImg = null) {
    if (!isJsQRAvailable()) return null;

    const target = sourceImg || canvas;
    const scale = Math.min(1, maxDim / Math.max(sw, sh, 1));

    canvas.width = Math.max(1, Math.round(sw * scale));
    canvas.height = Math.max(1, Math.round(sh * scale));

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(target, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return window.jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: "attemptBoth"
    });
  }

  function scanRotated90(img, quarterTurns, maxDim = ROT_MAX_DIM) {
    if (!isJsQRAvailable()) return null;

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const turns = ((quarterTurns % 4) + 4) % 4;
    const swap = turns % 2 === 1;

    const rotCanvas = document.createElement("canvas");
    const rctx = rotCanvas.getContext("2d", { willReadFrequently: true });

    const scale = Math.min(1, maxDim / Math.max(srcW, srcH, 1));
    const w = Math.max(1, Math.round(srcW * scale));
    const h = Math.max(1, Math.round(srcH * scale));

    rotCanvas.width = swap ? h : w;
    rotCanvas.height = swap ? w : h;

    rctx.save();
    rctx.translate(rotCanvas.width / 2, rotCanvas.height / 2);
    rctx.rotate((turns * Math.PI) / 2);
    rctx.drawImage(img, -w / 2, -h / 2, w, h);
    rctx.restore();

    const data = rctx.getImageData(0, 0, rotCanvas.width, rotCanvas.height);
    return window.jsQR(data.data, data.width, data.height, {
      inversionAttempts: "attemptBoth"
    });
  }

  function detectQRWithJsQR(img) {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h || !isJsQRAvailable()) return null;

    // 1. Full image pass (downscaled when larger than 1500px)
    let code = scanCanvasRegion(0, 0, w, h, MAX_SCAN_DIM, img);
    if (code && code.data) return code.data;

    // 2. Center crop pass (screenshots with headers/footers/sidebars)
    const cw = Math.round(w * 0.65);
    const ch = Math.round(h * 0.65);
    const cx = Math.round((w - cw) / 2);
    const cy = Math.round((h - ch) / 2);
    code = scanCanvasRegion(cx, cy, cw, ch, CROP_MAX_DIM, img);
    if (code && code.data) return code.data;

    // 3. Lower-half center crop (common in payment/bill screenshots)
    const lw = Math.round(w * 0.72);
    const lh = Math.round(h * 0.58);
    const lx = Math.round((w - lw) / 2);
    const ly = Math.round(h * 0.25);
    code = scanCanvasRegion(lx, ly, lw, lh, CROP_MAX_DIM, img);
    if (code && code.data) return code.data;

    // 4. Rotated fallbacks (90°, 180°, 270°)
    for (const turns of [1, 2, 3]) {
      code = scanRotated90(img, turns, ROT_MAX_DIM);
      if (code && code.data) return code.data;
    }

    return null;
  }

  async function detectQRWithBarcodeDetector(img) {
    if (!isBarcodeDetectorAvailable()) return null;

    try {
      const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) return null;

      // Downscale to <= 1500px on a canvas before passing to BarcodeDetector
      const scale = Math.min(1, MAX_SCAN_DIM / Math.max(w, h, 1));
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, w, h, 0, 0, canvas.width, canvas.height);

      const detected = await detector.detect(canvas);
      if (detected && detected.length > 0 && detected[0].rawValue) {
        return detected[0].rawValue;
      }
    } catch {
      // Fall through cleanly if the browser lacks qr_code format support
    }

    return null;
  }

  async function detectQRFromImage(img) {
    const jsQRData = detectQRWithJsQR(img);
    if (jsQRData) return jsQRData;

    const nativeData = await detectQRWithBarcodeDetector(img);
    if (nativeData) return nativeData;

    return null;
  }

  function resetResultUI() {
    results.classList.remove("visible");
    extraMeta.classList.remove("visible");
    extraMeta.textContent = "";
    rawQrBox.textContent = "";
    rawDetails.hidden = true;
    rawDetails.open = false;
    statusBadge.classList.remove("is-fallback");
    payeeWarning.hidden = false;
    if (verifyDetails) {
      verifyDetails.hidden = false;
      verifyDetails.open = false;
    }
    extractedValue = "";
    extractedName = "";
    extractedUpi = { pa: "", am: "", cu: "INR", tn: "" };
    clearTimeout(copyTimer);
    copyLabel.textContent = "Copy UPI ID";
    copyButton.setAttribute("aria-label", "Copy UPI ID (Shortcut: C)");
    copyButton.title = "Copy UPI ID (Shortcut: C)";
    const resultShareBtn = results.querySelector(".js-share-btn");
    if (resultShareBtn) {
      const label = resultShareBtn.querySelector("span");
      if (label) label.textContent = "Share";
      resultShareBtn.setAttribute("aria-label", "Share QR to UPI tool link");
    }
  }

  function resetAll() {
    scanRunId += 1;
    input.value = "";
    resetResultUI();
    clearImageURL();

    fileInfo.classList.remove("visible");
    hideMessage();
    hideToast();

    fileName.textContent = "";
    fileSize.textContent = "";

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    canvas.width = 0;
    canvas.height = 0;

    uploadArea.focus({ preventScroll: true });
    uploadArea.scrollIntoView({
      behavior: scrollBehavior(),
      block: "center"
    });
  }

  function processFile(file) {
    scanRunId += 1;
    const currentRun = scanRunId;

    hideMessage();
    resetResultUI();

    if (!file || !file.type || !file.type.startsWith("image/")) {
      showMessage(
        "Please pick an image file like PNG, JPG, or a screenshot.",
        "error"
      );
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      showMessage(
        "That image is too big (" + formatBytes(file.size) + "). Please pick one under 15 MB.",
        "error"
      );
      return;
    }

    if (!isJsQRAvailable() && !isBarcodeDetectorAvailable()) {
      showMessage(
        "The QR reader could not load right now. Check your internet connection and refresh the page.",
        "error"
      );
      return;
    }

    fileName.textContent = file.name || "Pasted screenshot";
    fileSize.textContent = formatBytes(file.size);
    fileInfo.classList.add("visible");

    showMessage("Reading your QR image on this device...", "info");

    clearImageURL();
    imageURL = URL.createObjectURL(file);

    const currentURL = imageURL;
    const img = new Image();
    activeImage = img;

    img.onload = async () => {
      if (currentRun !== scanRunId || currentURL !== imageURL || activeImage !== img) {
        return;
      }

      try {
        const decodedData = await detectQRFromImage(img);
        if (currentRun !== scanRunId) return;

        if (!decodedData) {
          showMessage(
            "No QR found. Try cropping closer to the square or using a clearer screenshot.",
            "error"
          );
          return;
        }

        parseQR(decodedData);
      } catch {
        if (currentRun !== scanRunId) return;
        showMessage(
          "Could not read this image. Try another JPG or PNG screenshot.",
          "error"
        );
      }
    };

    img.onerror = () => {
      if (currentRun !== scanRunId || currentURL !== imageURL || activeImage !== img) {
        return;
      }
      showMessage(
        "Could not open this image. It may be broken or saved in a format your browser cannot open.",
        "error"
      );
      clearImageURL();
    };

    img.src = currentURL;
  }

  function appendMetaItem(container, label, value) {
    if (!value) return;
    const wrapper = document.createElement("div");
    wrapper.className = "meta-item";

    const dt = document.createElement("dt");
    dt.textContent = label;

    const dd = document.createElement("dd");
    dd.textContent = value;

    wrapper.appendChild(dt);
    wrapper.appendChild(dd);
    container.appendChild(wrapper);
  }

  function formatAmount(rawAmount, rawCurrency) {
    const amount = rawAmount.trim();
    if (!amount) return "";

    const currency = (rawCurrency.trim() || "INR").toUpperCase();
    const numeric = Number(amount);
    const displayNum = Number.isFinite(numeric) ? numeric.toString() : amount;

    if (currency === "INR") {
      return "₹" + displayNum + " (INR)";
    }
    return currency + " " + displayNum;
  }

  function showRawFallback(rawData, reasonText) {
    extractedValue = rawData;
    extractedName = "Non-UPI QR";
    extractedUpi = { pa: "", am: "", cu: "INR", tn: "" };

    resultsHeading.textContent = "What we found";
    statusBadge.textContent = "TEXT ONLY";
    statusBadge.classList.add("is-fallback");
    nameFieldLabel.textContent = "QR TYPE";
    extractedFieldLabel.textContent = "RAW QR TEXT";
    upiText.textContent = rawData;
    nameText.textContent = extractedName;
    avatar.textContent = "Q";
    payeeWarning.hidden = true;
    if (verifyDetails) {
      verifyDetails.hidden = true;
      verifyDetails.open = false;
    }

    copyLabel.textContent = "Copy text";
    copyButton.setAttribute("aria-label", "Copy QR text (Shortcut: C)");
    copyButton.title = "Copy QR text (Shortcut: C)";

    rawQrBox.textContent = rawData;
    rawDetails.hidden = false;
    rawDetails.open = false;

    results.classList.add("visible");
    showMessage(reasonText, "info");
    results.focus({ preventScroll: true });
    results.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" });
  }

  /**
   * Parse case-insensitive upi://pay?... using URLSearchParams.
   * URLSearchParams decodes both '+' and '%20' into spaces consistently.
   */
  function parseUpiPayload(trimmedData) {
    const match = /^upi:\/\/pay(?:\?([^#]*))?(?:#.*)?$/i.exec(trimmedData);
    if (!match) return null;

    const queryString = match[1] || "";
    const params = new URLSearchParams(queryString);

    return {
      pa: (params.get("pa") || "").trim(),
      pn: (params.get("pn") || "").trim(),
      am: (params.get("am") || "").trim(),
      cu: (params.get("cu") || "INR").trim().toUpperCase(),
      tn: (params.get("tn") || "").trim(),
      mc: (params.get("mc") || "").trim(),
      tr: (params.get("tr") || "").trim()
    };
  }

  function parseQR(data) {
    const trimmedData = (data || "").trim();
    if (!trimmedData) {
      showMessage(
        "This QR code looks blank. Try a clearer screenshot.",
        "error"
      );
      return;
    }

    const parsed = parseUpiPayload(trimmedData);

    if (!parsed) {
      showRawFallback(
        trimmedData,
        "This QR does not contain a UPI payment link. You can still read or copy the raw QR text below."
      );
      return;
    }

    if (!parsed.pa || !/^[^@\s]+@[^@\s]+$/.test(parsed.pa)) {
      showRawFallback(
        trimmedData,
        "We could not find a UPI ID in this QR. Open Show full QR text below to check it."
      );
      return;
    }

    extractedValue = parsed.pa;
    extractedName = parsed.pn || "Not included in QR";
    extractedUpi = {
      pa: parsed.pa,
      am: parsed.am,
      cu: parsed.cu || "INR",
      tn: parsed.tn
    };

    const resultShareBtn = results.querySelector(".js-share-btn");
    if (resultShareBtn) {
      const label = resultShareBtn.querySelector("span");
      if (label) label.textContent = "Share details";
      resultShareBtn.setAttribute("aria-label", "Share UPI ID details");
    }

    resultsHeading.textContent = "QR details";
    statusBadge.textContent = "✓ QR READ";
    statusBadge.classList.remove("is-fallback");
    nameFieldLabel.textContent = "Name in QR";
    extractedFieldLabel.textContent = "UPI ID";
    upiText.textContent = extractedValue;
    nameText.textContent = extractedName;
    avatar.textContent = [...(parsed.pn || parsed.pa)][0] || "U";
    payeeWarning.hidden = false;
    if (verifyDetails) {
      verifyDetails.hidden = false;
      verifyDetails.open = false;
    }

    copyLabel.textContent = "Copy UPI ID";
    copyButton.setAttribute("aria-label", "Copy UPI ID (Shortcut: C)");
    copyButton.title = "Copy UPI ID (Shortcut: C)";

    extraMeta.textContent = "";
    const formattedAmount = formatAmount(parsed.am, parsed.cu);
    appendMetaItem(extraMeta, "Suggested amount", formattedAmount);
    appendMetaItem(extraMeta, "Note", parsed.tn);
    appendMetaItem(extraMeta, "Reference ID", parsed.tr);

    if (extraMeta.childNodes.length > 0) {
      extraMeta.classList.add("visible");
    }

    rawQrBox.textContent = "";
    rawDetails.hidden = true;
    rawDetails.open = false;

    results.classList.add("visible");
    showMessage(
      "UPI ID ready. Copy it and check the bank name in your payment app before paying.",
      "success"
    );

    results.focus({ preventScroll: true });
    results.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" });
  }

  // Copy only the extracted UPI ID or fallback QR content. No payment is initiated.
  async function copyUPI() {
    if (!extractedValue) return;

    const isUpi = extractedFieldLabel.textContent === "UPI ID";
    const defaultLabel = isUpi ? "Copy UPI ID" : "Copy text";
    const toastMsg = isUpi
      ? "UPI ID copied. Paste it into your payment app."
      : "QR text copied.";

    const markCopied = () => {
      copyLabel.textContent = "Copied!";
      copyButton.setAttribute("aria-label", "Copied to clipboard");
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copyLabel.textContent = defaultLabel;
        copyButton.setAttribute("aria-label", defaultLabel + " (Shortcut: C)");
      }, 2000);
      showToast(toastMsg);
    };

    try {
      if (!navigator.clipboard || !window.isSecureContext) {
        throw new Error("Clipboard API unavailable");
      }

      await navigator.clipboard.writeText(extractedValue);
      markCopied();
    } catch {
      const textArea = document.createElement("textarea");
      textArea.value = extractedValue;
      textArea.setAttribute("readonly", "");
      textArea.style.position = "fixed";
      textArea.style.opacity = "0";

      document.body.appendChild(textArea);
      textArea.select();

      let copied = false;
      try {
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      }
      textArea.remove();

      if (copied) {
        markCopied();
      } else {
        showMessage(
          "Could not copy automatically. Select the text above and copy it yourself.",
          "error"
        );
      }
    }
  }

  function openPaymentApp(scheme, appName) {
    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    const infoText = isMobile
      ? "Opening " + appName + ". Paste the UPI ID and check the bank name before paying."
      : "App buttons work best on a phone with " + appName + " installed. Paste the copied UPI ID there.";

    showMessage(infoText, "info");
    showToast(isMobile ? "Opening " + appName + "..." : "Paste the copied UPI ID on your phone.");

    window.location.href = scheme;
  }

  // Event listeners
  browseButton.addEventListener("click", event => {
    event.stopPropagation();
    input.click();
  });

  uploadArea.addEventListener("click", event => {
    if (event.target.closest("button")) return;
    input.click();
  });

  uploadArea.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      input.click();
    }
  });

  pasteImageButton.addEventListener("click", async event => {
    event.stopPropagation();

    if (
      !navigator.clipboard ||
      typeof navigator.clipboard.read !== "function" ||
      !window.isSecureContext
    ) {
      showMessage(
        "Your browser cannot read the clipboard from this button. Press Ctrl+V (or Cmd+V) to paste your screenshot.",
        "info"
      );
      return;
    }

    try {
      const clipboardItems = await navigator.clipboard.read();
      for (const item of clipboardItems) {
        const imageType = item.types.find(type => type.startsWith("image/"));
        if (imageType) {
          const blob = await item.getType(imageType);
          const ext = (imageType.split("/")[1] || "png").split("+")[0];
          const file = new File([blob], "clipboard-qr." + ext, { type: imageType });
          processFile(file);
          return;
        }
      }
      showMessage(
        "No image found. Copy a QR screenshot first, then try again.",
        "info"
      );
    } catch {
      showMessage(
        "Clipboard paste was blocked. Press Ctrl+V (or Cmd+V) to paste your screenshot.",
        "info"
      );
    }
  });

  input.addEventListener("change", () => {
    const file = input.files && input.files[0];
    if (file) processFile(file);
  });

  copyButton.addEventListener("click", copyUPI);
  clearFileButton.addEventListener("click", resetAll);
  document.getElementById("resetButton").addEventListener("click", resetAll);

  document.getElementById("phonepeButton").addEventListener("click", () => {
    openPaymentApp("phonepe://", "PhonePe");
  });

  document.getElementById("gpayButton").addEventListener("click", () => {
    openPaymentApp("tez://", "Google Pay");
  });

  document.getElementById("paytmButton").addEventListener("click", () => {
    openPaymentApp("paytmmp://", "Paytm");
  });

  // Quick 'C' keyboard shortcut when results are visible
  window.addEventListener("keydown", event => {
    if (!extractedValue) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (event.key.toLowerCase() === "c") {
      event.preventDefault();
      copyUPI();
    }
  });

  // Drag-and-drop support
  ["dragenter", "dragover"].forEach(eventName => {
    uploadArea.addEventListener(eventName, event => {
      event.preventDefault();
      uploadArea.classList.add("dragging");
    });
  });

  ["dragleave", "drop"].forEach(eventName => {
    uploadArea.addEventListener(eventName, event => {
      event.preventDefault();
      uploadArea.classList.remove("dragging");
    });
  });

  uploadArea.addEventListener("drop", event => {
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) processFile(file);
  });

  // Paste (Ctrl+V / Cmd+V) support
  window.addEventListener("paste", event => {
    const items = event.clipboardData && event.clipboardData.items;
    if (!items) return;

    for (let i = 0; i < items.length; i += 1) {
      if (items[i].type.startsWith("image/")) {
        const file = items[i].getAsFile();
        if (file) {
          event.preventDefault();
          processFile(file);
          break;
        }
      }
    }
  });

  window.addEventListener("beforeunload", clearImageURL);
})();
