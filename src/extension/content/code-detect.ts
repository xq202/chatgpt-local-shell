import { PLATFORM, getPlatformCodeBlock } from "./platforms.ts";

export const SUPPORTED_LANGS = new Set([
  "shell-exec",
  "bash",
  "sh",
  "zsh",
  "shell",
  "terminal",
  "console",
]);

export const GENERIC_CODE_HEADERS = new Set([
  "đoạn mã",
  "văn bản",
  "code snippet",
  "code",
  "text",
  "plain text",
  "plaintext",
  "snippet",
  "shell-exec",
]);

export const MANUAL_SHELL_MARKER_RE = /^#\s*(no-exec|manual|guide|example|ignore)\b/i;

export function getCodeElement(preEl: HTMLElement): HTMLElement {
  return (
    preEl.querySelector<HTMLElement>(
      '[data-virtualized-code-find-root="true"] [role="textbox"][aria-readonly="true"], .app-code-rows, code, .cm-content, .view-lines'
    ) || preEl
  );
}

export function extractCodeText(preEl: HTMLElement, codeEl?: HTMLElement | null): string {
  const target = codeEl || getCodeElement(preEl);
  if (!target) return "";
  const appCodeRows = target.classList?.contains("app-code-rows")
    ? target
    : target.querySelector?.<HTMLElement>(".app-code-rows") ||
      preEl?.querySelector?.<HTMLElement>(".app-code-rows");
  if (appCodeRows) {
    const rows = [...appCodeRows.querySelectorAll<HTMLElement>(".app-code-row")];
    if (rows.length) {
      return rows
        .map((row) => {
          const textEl = row.querySelector<HTMLElement>(".app-code-text") || row;
          return (textEl.innerText || textEl.textContent || "").replace(/\u00a0/g, " ");
        })
        .join("\n");
    }
  }
  const virtualLines = [...target.querySelectorAll<HTMLElement>("[data-line-index]")];
  if (virtualLines.length) {
    return virtualLines
      .map((line) => (line.innerText || line.textContent || "").replace(/\u00a0/g, " "))
      .join("\n");
  }
  const viewLines = target.classList?.contains("view-lines")
    ? target
    : target.querySelector?.<HTMLElement>(".view-lines") ||
      preEl?.querySelector?.<HTMLElement>(".view-lines");
  if (viewLines) {
    const lines = [...viewLines.querySelectorAll<HTMLElement>(".view-line")];
    if (lines.length) {
      return lines
        .map((line) => (line.innerText || line.textContent || "").replace(/\u00a0/g, " "))
        .join("\n");
    }
  }
  return (target.innerText || target.textContent || "").replace(/\u00a0/g, " ");
}

export function isManualInstructionBlock(text: string): boolean {
  const trimmed = String(text || "").trim();
  if (!trimmed) return false;
  const firstLine = trimmed.split("\n", 1)[0].trim();
  return MANUAL_SHELL_MARKER_RE.test(firstLine);
}

export function looksLikeShellCommand(text: string): boolean {
  const trimmed = String(text || "").trim();
  if (!trimmed) return false;
  if (isManualInstructionBlock(trimmed)) return false;
  if (/^#\s*shell-exec\b/i.test(trimmed)) return true;

  // Exclude obvious non-shell data/code formats
  if (
    /^(\{|\[|<[!a-zA-Z?]|import\s+|from\s+\S+\s+import\s+|def\s+\w+\s*\(|class\s+\w+|function\s+\w+|const\s+\w+\s*=|let\s+\w+\s*=|var\s+\w+\s*=|package\s+\w+)/.test(
      trimmed
    )
  ) {
    return false;
  }

  return true;
}

export function detectLang(preEl: HTMLElement, codeEl?: HTMLElement | null): string {
  if (
    !preEl ||
    preEl.classList?.contains("cls-output") ||
    preEl.closest?.(".cls-output, .cls-bar, #cls-floating-pill, .cls-output-wrapper")
  ) {
    return "";
  }

  const directDataLang = (
    codeEl?.getAttribute?.("data-language") ||
    codeEl?.getAttribute?.("data-lang") ||
    preEl.getAttribute?.("data-language") ||
    preEl.getAttribute?.("data-lang") ||
    ""
  )
    .trim()
    .toLowerCase();
  if (SUPPORTED_LANGS.has(directDataLang)) return directDataLang;

  const cls = `${typeof codeEl?.className === "string" ? codeEl.className : ""} ${
    typeof preEl?.className === "string" ? preEl.className : ""
  }`;
  const match = cls.match(/language-([a-z0-9_-]+)/i);
  if (match) return match[1].toLowerCase();

  const platformCodeBlock = getPlatformCodeBlock(preEl);

  let sawGenericHeader = false;

  if (PLATFORM === "ptero" && platformCodeBlock) {
    const infoEl = platformCodeBlock.querySelector(".chat-code-block-lang");
    const infoLabel = (infoEl?.textContent || "").trim().toLowerCase();
    if (SUPPORTED_LANGS.has(infoLabel)) return infoLabel;
    if (GENERIC_CODE_HEADERS.has(infoLabel)) sawGenericHeader = true;
    if (infoLabel) return "";
  }

  if (PLATFORM === "zai" && platformCodeBlock) {
    const labelEl = platformCodeBlock.querySelector(":scope>div.absolute.pl-2.py-1");
    const label = (labelEl?.textContent || "").trim().toLowerCase();
    if (SUPPORTED_LANGS.has(label)) return label;
    if (label && !GENERIC_CODE_HEADERS.has(label)) return "";
    if (label) sawGenericHeader = true;
  }

  if (PLATFORM === "deepseek" && platformCodeBlock) {
    const infoEl = platformCodeBlock.querySelector(
      ".md-code-block-infostring, .md-code-block-banner span, .md-code-block-banner-wrap span"
    );
    const infoLabel = (infoEl?.textContent || "").trim().toLowerCase();
    if (SUPPORTED_LANGS.has(infoLabel)) return infoLabel;
  }

  if (PLATFORM === "qwen") {
    if (platformCodeBlock) {
      const dataLang = (
        platformCodeBlock.getAttribute("data-language") ||
        platformCodeBlock.getAttribute("data-lang") ||
        preEl.getAttribute("data-language") ||
        preEl.getAttribute("data-lang") ||
        ""
      )
        .trim()
        .toLowerCase();
      if (SUPPORTED_LANGS.has(dataLang)) return dataLang;

      const infoEls = platformCodeBlock.querySelectorAll(
        ".qwen-markdown-code-header span, [class*='code-header'] span, [class*='code-block-header'] span, [class*='codeHeader'] span, [class*='code-block'] [class*='lang'], [class*='code-block-title'], [class*='language']"
      );
      for (const infoEl of infoEls) {
        const infoLabel = (infoEl?.textContent || "").trim().toLowerCase();
        if (SUPPORTED_LANGS.has(infoLabel)) return infoLabel;
        if (GENERIC_CODE_HEADERS.has(infoLabel)) sawGenericHeader = true;
      }
    }

    const prevSibling = preEl.previousElementSibling;
    if (prevSibling && !prevSibling.classList?.contains("cls-bar")) {
      for (const el of [prevSibling, ...prevSibling.querySelectorAll("span, div, p")]) {
        const label = (el.textContent || "").trim().toLowerCase();
        if (SUPPORTED_LANGS.has(label)) return label;
        if (GENERIC_CODE_HEADERS.has(label)) sawGenericHeader = true;
      }
    }
  }

  let copilotSawMisdetectedHtml = false;

  if (PLATFORM === "copilot") {
    if (platformCodeBlock) {
      const dataLang = (
        platformCodeBlock.getAttribute("data-language") ||
        platformCodeBlock.getAttribute("data-lang") ||
        preEl.getAttribute("data-language") ||
        preEl.getAttribute("data-lang") ||
        ""
      )
        .trim()
        .toLowerCase();
      if (SUPPORTED_LANGS.has(dataLang)) return dataLang;

      const infoEls = platformCodeBlock.querySelectorAll(
        "[class*='header'] span, [class*='Header'] span, [class*='lang'], [class*='language']"
      );
      for (const infoEl of infoEls) {
        const infoLabel = (infoEl?.textContent || "").trim().toLowerCase();
        if (SUPPORTED_LANGS.has(infoLabel)) return infoLabel;
        if (GENERIC_CODE_HEADERS.has(infoLabel)) sawGenericHeader = true;
        if (infoLabel === "html" || infoLabel === "xml") copilotSawMisdetectedHtml = true;
      }
    }

    const prevSibling = preEl.previousElementSibling;
    if (prevSibling && !prevSibling.classList?.contains("cls-bar")) {
      for (const el of [prevSibling, ...prevSibling.querySelectorAll("span, div, p")]) {
        const label = (el.textContent || "").trim().toLowerCase();
        if (SUPPORTED_LANGS.has(label)) return label;
        if (GENERIC_CODE_HEADERS.has(label)) sawGenericHeader = true;
        if (label === "html" || label === "xml") copilotSawMisdetectedHtml = true;
      }
    }
  }

  const roots = [
    platformCodeBlock,
    preEl.parentElement,
    preEl.parentElement?.parentElement,
    preEl.parentElement?.parentElement?.parentElement,
  ].filter((root): root is HTMLElement => Boolean(root));

  for (const root of new Set(roots)) {
    if (root.querySelectorAll("pre, .cm-editor, .monaco-editor").length > 1) continue;

    for (const el of root.querySelectorAll("span, div, button")) {
      if (el.closest(".cls-output, .cls-bar, #cls-floating-pill, .cls-output-wrapper")) {
        continue;
      }
      if (
        el === preEl ||
        el.contains(preEl) ||
        (codeEl && (codeEl.contains(el) || el.contains(codeEl)))
      ) {
        continue;
      }

      const label = (el.textContent || "").trim().toLowerCase();
      if (SUPPORTED_LANGS.has(label)) return label;
      if (
        (PLATFORM === "gemini" || PLATFORM === "qwen" || PLATFORM === "copilot") &&
        GENERIC_CODE_HEADERS.has(label)
      ) {
        sawGenericHeader = true;
      }
      if (PLATFORM === "copilot" && (label === "html" || label === "xml")) {
        copilotSawMisdetectedHtml = true;
      }
    }
  }

  if (PLATFORM === "gemini" && sawGenericHeader) {
    const codeText = extractCodeText(preEl, codeEl);
    if (looksLikeShellCommand(codeText)) {
      return "shell-exec";
    }
    return "bash";
  }

  if (PLATFORM === "qwen") {
    const codeText = extractCodeText(preEl, codeEl);
    if (looksLikeShellCommand(codeText)) {
      return "shell-exec";
    }
    if (sawGenericHeader) return "bash";
  }

  if (PLATFORM === "copilot") {
    const codeText = extractCodeText(preEl, codeEl);
    if (looksLikeShellCommand(codeText)) {
      return "shell-exec";
    }
    if (sawGenericHeader && !copilotSawMisdetectedHtml) return "bash";
  }

  if (PLATFORM === "zai" || PLATFORM === "ptero") {
    const codeText = extractCodeText(preEl, codeEl);
    const hasProgConstructs =
      /^\s*(def\s|class\s|import\s|from\s+\S+\s+import\s|function\s|const\s|package\s|#include|using\s)/m.test(
        codeText
      );
    if (!hasProgConstructs && looksLikeShellCommand(codeText)) {
      return "shell-exec";
    }
    if (sawGenericHeader) return "bash";
  }

  return "";
}

export function getCodeBlockHost(preEl: HTMLElement | null): HTMLElement | null {
  if (!preEl) return null;
  if (PLATFORM === "ptero") {
    const block = preEl.closest<HTMLElement>(".chat-code-block");
    if (block && block.parentElement) return block;
  }
  if (PLATFORM === "zai") {
    const appCode = preEl.closest<HTMLElement>(".app-code[data-code-view]") || preEl;
    const langWrap = appCode.parentElement;
    const outerCard = langWrap?.parentElement;
    if (outerCard && outerCard.parentElement && outerCard.querySelector(".copy-code-button")) {
      return outerCard;
    }
    if (appCode && appCode.parentElement) return appCode;
  }
  if (PLATFORM === "chatgpt") {
    // Attach outside ChatGPT's inner React/CodeMirror code wrapper to avoid React reconciliation crashes
    const outerCard = preEl.closest<HTMLElement>(".contain-inline-size, [class*='contain-inline-size']");
    if (outerCard && outerCard.parentElement) return outerCard;
    const markdownParent = preEl.closest<HTMLElement>(".markdown, .prose");
    if (markdownParent) {
      let cur: HTMLElement | null = preEl;
      while (cur && cur.parentElement && cur.parentElement !== markdownParent) {
        cur = cur.parentElement;
      }
      if (cur && cur.parentElement === markdownParent) return cur;
    }
  }
  return preEl;
}
