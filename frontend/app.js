/**
 * Vouch — Client Application Logic (frontend/app.js)
 * ---------------------------------------------------
 * Pure vanilla JavaScript. Handles:
 * - Real-time SSE streaming of claim verification results
 * - Strict adherence to Core UX rules (zero popups on all-correct)
 * - Problem sentence highlighting and non-blocking slide-in drawer
 * - User feedback capture ("Was this flag correct?")
 * - Persistent "View issues (N)" reopening without re-verification
 */

(function () {
  "use strict";

  // DOM Elements
  const aiAnswerInput = document.getElementById("aiAnswerInput");
  const highlightBackdrop = document.getElementById("highlightBackdrop");
  const charCount = document.getElementById("charCount");
  const toggleQuestionBtn = document.getElementById("toggleQuestionBtn");
  const questionField = document.getElementById("questionField");
  const aiQuestionInput = document.getElementById("aiQuestionInput");

  // Sample Buttons
  const sampleCorrectBtn = document.getElementById("sampleCorrectBtn");
  const sampleWrongBtn = document.getElementById("sampleWrongBtn");
  const sampleUncertainBtn = document.getElementById("sampleUncertainBtn");

  // Actions & Progress
  const checkBtn = document.getElementById("checkBtn");
  const checkBtnText = document.getElementById("checkBtnText");
  const checkBtnSpinner = document.getElementById("checkBtnSpinner");
  const clearBtn = document.getElementById("clearBtn");
  const viewIssuesBtn = document.getElementById("viewIssuesBtn");
  const checkedStatusIndicator = document.getElementById("checkedStatusIndicator");
  const hideCheckedBadgeSetting = document.getElementById("hideCheckedBadgeSetting");

  const progressContainer = document.getElementById("progressContainer");
  const progressText = document.getElementById("progressText");
  const progressPercent = document.getElementById("progressPercent");
  const progressBarFill = document.getElementById("progressBarFill");

  // Slide-in Drawer & Alerts
  const slidePanel = document.getElementById("slidePanel");
  const panelBackdrop = document.getElementById("panelBackdrop");
  const closePanelBtn = document.getElementById("closePanelBtn");
  const issuesCountPill = document.getElementById("issuesCountPill");
  const primaryAlertsList = document.getElementById("primaryAlertsList");
  const minorDetails = document.getElementById("minorDetails");
  const minorCount = document.getElementById("minorCount");
  const minorAlertsList = document.getElementById("minorAlertsList");
  const statusNotification = document.getElementById("statusNotification");

  // State
  let isChecking = false;
  let currentSessionId = null;
  let accumulatedClaims = [];
  let lastIssues = null; // store last WRONG/NOT_SURE claims for "View issues"
  let lastOriginalText = "";
  let activeAbortController = null;
  let receivedDone = false;
  let receivedError = false;

  // ---------------------------------------------------------------------------
  // 1. Textarea Character Counter & Backdrop Synchronization
  // ---------------------------------------------------------------------------
  function updateCharCount() {
    const len = aiAnswerInput.value.length;
    charCount.textContent = `${len.toLocaleString()} / 6,000`;
    if (len > 5800) {
      charCount.style.color = "var(--verdict-wrong-text)";
    } else {
      charCount.style.color = "var(--text-faint)";
    }
  }

  aiAnswerInput.addEventListener("input", () => {
    updateCharCount();
    highlightBackdrop.innerHTML = "";
    hideCheckedBadge();
    hideNotification();
  });

  aiAnswerInput.addEventListener("scroll", () => {
    highlightBackdrop.scrollTop = aiAnswerInput.scrollTop;
  });

  if (toggleQuestionBtn) {
    toggleQuestionBtn.addEventListener("click", () => {
      const isHidden = questionField.style.display === "none";
      questionField.style.display = isHidden ? "block" : "none";
      toggleQuestionBtn.textContent = isHidden
        ? "− Hide question prompt"
        : "+ Add original prompt or question (optional)";
    });
  }

  // ---------------------------------------------------------------------------
  // 2. Pre-made Sample Prompts
  // ---------------------------------------------------------------------------
  const SAMPLE_TEXTS = {
    correct:
      "The Eiffel Tower is located on the Champ de Mars in Paris, France. It was completed in 1889 as the entrance arch for the World's Fair. It was named after engineer Gustave Eiffel.",
    wrong:
      "The Eiffel Tower was completed in 1999 for the new millennium. It is located in Paris, France. It was designed by Gustave Eiffel.",
    uncertain:
      "Scientists confirmed radio signals from aliens yesterday. The Earth has one natural satellite.",
  };

  function loadSample(key) {
    aiAnswerInput.value = SAMPLE_TEXTS[key] || "";
    updateCharCount();
    resetResults();
  }

  if (sampleCorrectBtn) sampleCorrectBtn.addEventListener("click", () => loadSample("correct"));
  if (sampleWrongBtn) sampleWrongBtn.addEventListener("click", () => loadSample("wrong"));
  if (sampleUncertainBtn) sampleUncertainBtn.addEventListener("click", () => loadSample("uncertain"));

  // ---------------------------------------------------------------------------
  // 3. Reset & Panel Control Helpers
  // ---------------------------------------------------------------------------
  function hideCheckedBadge() {
    if (checkedStatusIndicator) {
      checkedStatusIndicator.style.display = "none";
    }
  }

  function showCheckedBadge() {
    if (checkedStatusIndicator && !(hideCheckedBadgeSetting && hideCheckedBadgeSetting.checked)) {
      checkedStatusIndicator.style.display = "inline-flex";
      const span = checkedStatusIndicator.querySelector("span");
      if (span) span.textContent = "All correct";
    }
  }

  function openSlidePanel() {
    slidePanel.classList.add("open");
    panelBackdrop.classList.add("active");
    if (viewIssuesBtn) {
      viewIssuesBtn.setAttribute("aria-expanded", "true");
    }
  }

  function closeSlidePanel() {
    slidePanel.classList.remove("open");
    panelBackdrop.classList.remove("active");
    if (viewIssuesBtn) {
      viewIssuesBtn.setAttribute("aria-expanded", "false");
    }
  }

  if (closePanelBtn) closePanelBtn.addEventListener("click", closeSlidePanel);
  if (panelBackdrop) panelBackdrop.addEventListener("click", closeSlidePanel);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && slidePanel && slidePanel.classList.contains("open")) {
      closeSlidePanel();
    }
  });

  function hideNotification() {
    if (statusNotification) {
      statusNotification.style.display = "none";
      statusNotification.textContent = "";
      statusNotification.className = "status-notification";
    }
  }

  function showNotification(message, type = "info") {
    if (statusNotification) {
      statusNotification.textContent = message;
      statusNotification.className = `status-notification ${type}`;
      statusNotification.style.display = "flex";
    }
  }

  function resetResults() {
    hideNotification();
    highlightBackdrop.innerHTML = "";
    hideCheckedBadge();
    closeSlidePanel();
    primaryAlertsList.innerHTML = "";
    minorAlertsList.innerHTML = "";
    minorDetails.style.display = "none";
    issuesCountPill.textContent = "0 issues";
    accumulatedClaims = [];
  }

  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      if (activeAbortController) {
        activeAbortController.abort();
        activeAbortController = null;
      }
      aiAnswerInput.value = "";
      if (aiQuestionInput) aiQuestionInput.value = "";
      updateCharCount();
      resetResults();
      lastIssues = null;
      lastOriginalText = "";
      if (viewIssuesBtn) {
        viewIssuesBtn.style.display = "none";
        viewIssuesBtn.setAttribute("aria-expanded", "false");
      }
    });
  }

  // View issues button click handler: reopens panel without backend call
  if (viewIssuesBtn) {
    viewIssuesBtn.addEventListener("click", () => {
      if (!lastIssues || lastIssues.length === 0) return;
      displayIssues(lastIssues, lastOriginalText);
    });
  }

  // ---------------------------------------------------------------------------
  // 4. Problem Sentence Highlighter
  // ---------------------------------------------------------------------------
  function renderHighlights(rawText, issues) {
    if (!issues || issues.length === 0) {
      highlightBackdrop.innerHTML = "";
      return;
    }

    let escaped = escapeHtml(rawText);

    issues.forEach((issue) => {
      const sentence = (issue.sentence || issue.original_sentence || "").trim();
      if (!sentence) return;

      const escapedSentence = escapeHtml(sentence);
      const highlightClass =
        issue.verdict === "WRONG" ? "highlight-wrong" : "highlight-notsure";

      if (escaped.includes(escapedSentence)) {
        escaped = escaped.replace(
          escapedSentence,
          `<mark class="${highlightClass}">${escapedSentence}</mark>`
        );
      }
    });

    highlightBackdrop.innerHTML = escaped;
  }

  // ---------------------------------------------------------------------------
  // 5. Alert Card Generator
  // ---------------------------------------------------------------------------
  function createAlertCard(claim) {
    const card = document.createElement("div");
    const isWrong = claim.verdict === "WRONG";
    card.className = `alert-card ${isWrong ? "verdict-wrong" : "verdict-notsure"}`;

    const iconSvg = isWrong
      ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`
      : `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>`;

    const verdictLabel = isWrong ? "This part may be wrong" : "Worth double-checking";

    let sourcesHtml = "";
    if (claim.sources && claim.sources.length > 0) {
      const items = claim.sources
        .map((s) => {
          const safe = safeUrl(s && s.url);
          if (!safe) return "";
          return `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer" class="source-link" title="${escapeHtml(s.title || safe)}">${escapeHtml(s.title || safe)}</a>`;
        })
        .filter(Boolean)
        .join("");
      if (items) {
        sourcesHtml = `
        <div class="alert-sources">
          <span class="sources-heading">Source:</span>
          ${items}
        </div>
      `;
      }
    }

    let correctionHtml = "";
    if (claim.correction) {
      correctionHtml = `
        <div class="alert-correction">
          <strong>What seems to be correct:</strong> ${escapeHtml(claim.correction)}
        </div>
      `;
    }

    card.innerHTML = `
      <div class="verdict-badge ${isWrong ? "verdict-wrong" : "verdict-notsure"}">
        ${iconSvg}
        <span>${escapeHtml(claim.verdict)}</span>
      </div>
      <div class="alert-sentence">"${escapeHtml(claim.sentence || claim.original_sentence || claim.claim_text)}"</div>
      <div class="explanation" style="display:none;">
        <p class="alert-reason">${escapeHtml(claim.reason || verdictLabel)}</p>
        ${correctionHtml}
        ${sourcesHtml}
      </div>
      <button type="button" class="btn-toggle-explanation">Show explanation</button>
      <div class="card-feedback-row">
        <span>Was this flag correct?</span>
        <div class="feedback-buttons">
          <button type="button" class="btn-feedback" data-vote="yes">Yes</button>
          <button type="button" class="btn-feedback" data-vote="no">No</button>
        </div>
      </div>
    `;

    const feedbackRow = card.querySelector(".card-feedback-row");
    const yesBtn = card.querySelector('button[data-vote="yes"]');
    const noBtn = card.querySelector('button[data-vote="no"]');
    const explanationDiv = card.querySelector(".explanation");
    const toggleBtn = card.querySelector(".btn-toggle-explanation");

    if (toggleBtn && explanationDiv) {
      toggleBtn.addEventListener("click", () => {
        const isHidden = explanationDiv.style.display === "none";
        explanationDiv.style.display = isHidden ? "block" : "none";
        toggleBtn.textContent = isHidden ? "Hide explanation" : "Show explanation";
      });
    }

    const handleVote = async (agreed) => {
      if (yesBtn) yesBtn.disabled = true;
      if (noBtn) noBtn.disabled = true;
      try {
        await fetch("/api/feedback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            session_id: currentSessionId,
            claim_text: claim.claim_text,
            assigned_verdict: claim.verdict,
            user_agreed: agreed,
          }),
        });
        feedbackRow.innerHTML = `<span class="feedback-acknowledged">Thank you for your feedback</span>`;
      } catch (err) {
        feedbackRow.innerHTML = `<span class="feedback-acknowledged">Recorded</span>`;
      }
    };

    if (yesBtn) yesBtn.addEventListener("click", () => handleVote(true));
    if (noBtn) noBtn.addEventListener("click", () => handleVote(false));

    return card;
  }

  // ---------------------------------------------------------------------------
  // 6. Display Issues Panel & Highlighting Helper
  // ---------------------------------------------------------------------------
  function displayIssues(issues, originalText) {
    hideCheckedBadge();
    renderHighlights(originalText, issues);

    const highAlerts = issues.filter(
      (i) => i.verdict === "WRONG" || i.importance === "high"
    );
    const minorAlerts = issues.filter(
      (i) => i.verdict !== "WRONG" && i.importance !== "high"
    );

    const visiblePrimary = highAlerts.slice(0, 3);
    const overflowToMinor = highAlerts.slice(3).concat(minorAlerts);

    primaryAlertsList.innerHTML = "";
    visiblePrimary.forEach((claim) => {
      primaryAlertsList.appendChild(createAlertCard(claim));
    });

    if (overflowToMinor.length > 0) {
      minorAlertsList.innerHTML = "";
      overflowToMinor.forEach((claim) => {
        minorAlertsList.appendChild(createAlertCard(claim));
      });
      minorCount.textContent = overflowToMinor.length;
      minorDetails.style.display = "block";
    } else {
      minorDetails.style.display = "none";
    }

    issuesCountPill.textContent = `${issues.length} issue${issues.length === 1 ? "" : "s"}`;
    openSlidePanel();
  }

  // ---------------------------------------------------------------------------
  // 7. Core Check Execution (Stream via SSE)
  // ---------------------------------------------------------------------------
  async function runCheck() {
    try {
      // 1. Reset all state, panel visibility, previous highlights & messages
      resetResults();

      const text = aiAnswerInput ? aiAnswerInput.value.trim() : "";
      if (!text) {
        showNotification("Please paste some text to check.", "warning");
        return;
      }

      if (isChecking) return;
      isChecking = true;
      receivedDone = false;
      receivedError = false;
      activeAbortController = new AbortController();

      // Update button & progress state
      if (checkBtn) checkBtn.disabled = true;
      if (checkBtnText) checkBtnText.textContent = "Checking...";
      if (checkBtnSpinner) checkBtnSpinner.style.display = "inline-block";

      if (progressContainer) {
        progressContainer.style.display = "block";
        progressText.textContent = "Reading claims...";
        progressPercent.textContent = "0%";
        progressBarFill.style.width = "0%";
        progressBarFill.style.backgroundColor = "var(--accent)";
      }

      const requestPayload = {
        text: text,
        question: aiQuestionInput ? aiQuestionInput.value.trim() || null : null,
      };

      const response = await fetch("/api/check", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify(requestPayload),
        signal: activeAbortController.signal,
      });

      if (!response.ok) {
        const errJson = await response.json().catch(() => ({}));
        throw new Error(errJson.detail || errJson.error || `Server returned ${response.status}`);
      }

      if (!response.body || typeof response.body.getReader !== "function") {
        throw new Error("Streaming response not supported by this browser.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop();

        for (const rawEvent of events) {
          parseServerEvent(rawEvent, text);
        }
      }

      // Flush remaining buffered event if stream closed without trailing \n\n
      buffer += decoder.decode();
      if (buffer.trim()) {
        parseServerEvent(buffer, text);
      }

      if (!receivedDone && !receivedError) {
        throw new Error("Connection closed before verification finished.");
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        return;
      }
      console.error("Verification error:", err);
      if (progressText) {
        progressText.textContent = "Couldn't check this right now, please try again";
      }
      if (progressBarFill) {
        progressBarFill.style.backgroundColor = "var(--text-faint)";
      }
      showNotification("Couldn't check this right now, please try again.", "error");
    } finally {
      // Guaranteed reset of loading and button state even on network/parse failure
      activeAbortController = null;
      isChecking = false;
      if (checkBtn) checkBtn.disabled = false;
      if (checkBtnText) checkBtnText.textContent = "Check text";
      if (checkBtnSpinner) checkBtnSpinner.style.display = "none";
      setTimeout(() => {
        if (progressContainer) {
          progressContainer.style.display = "none";
        }
      }, 1200);
    }
  }

  // ---------------------------------------------------------------------------
  // 8. EventStream Parser
  // ---------------------------------------------------------------------------
  function parseServerEvent(eventBlock, originalText) {
    const lines = eventBlock.split("\n");
    let eventType = "message";
    let dataStr = "";

    for (const line of lines) {
      if (line.startsWith("event: ")) {
        eventType = line.slice(7).trim();
      } else if (line.startsWith("data: ")) {
        dataStr = line.slice(6).trim();
      }
    }

    if (!dataStr) return;

    try {
      const data = JSON.parse(dataStr);

      if (eventType === "error") {
        receivedError = true;
        console.error("Server stream error:", data.message);
        showNotification(data.message || "Couldn't check this right now, please try again.", "error");
      } else if (eventType === "start") {
        currentSessionId = data.session_id;
        const count = data.checkable !== undefined ? data.checkable : data.total_claims;
        if (progressText) progressText.textContent = `Checking ${count ?? 0} claims...`;
      } else if (eventType === "progress") {
        if (progressText) progressText.textContent = `Checked ${data.current} of ${data.total} claims`;
        if (progressPercent) progressPercent.textContent = `${data.percentage}%`;
        if (progressBarFill) progressBarFill.style.width = `${data.percentage}%`;
      } else if (eventType === "claim_result") {
        accumulatedClaims.push(data);
      } else if (eventType === "done") {
        receivedDone = true;
        finishVerification(originalText);
      }
    } catch (e) {
      console.warn("Could not parse event JSON:", e, dataStr);
    }
  }

  // ---------------------------------------------------------------------------
  // 9. Final Verdict Aggregation & Display (Strict UX Compliance)
  // ---------------------------------------------------------------------------
  function finishVerification(originalText) {
    const issues = accumulatedClaims.filter(
      (c) => c.verdict === "WRONG" || c.verdict === "NOT_SURE"
    );

    lastIssues = issues;
    lastOriginalText = originalText;

    if (accumulatedClaims.length === 0) {
      if (viewIssuesBtn) {
        viewIssuesBtn.style.display = "none";
        viewIssuesBtn.setAttribute("aria-expanded", "false");
      }
      hideCheckedBadge();
      closeSlidePanel();
      highlightBackdrop.innerHTML = "";
      showNotification("No checkable factual claims found in this text.", "info");
    } else if (issues.length > 0) {
      if (viewIssuesBtn) {
        viewIssuesBtn.style.display = "";
        viewIssuesBtn.textContent = `View issues (${issues.length})`;
        viewIssuesBtn.setAttribute("aria-expanded", "false");
      }
      displayIssues(issues, originalText);
    } else {
      if (viewIssuesBtn) {
        viewIssuesBtn.style.display = "none";
        viewIssuesBtn.setAttribute("aria-expanded", "false");
      }
      showCheckedBadge();
      closeSlidePanel();
      highlightBackdrop.innerHTML = "";
    }
  }

  // ---------------------------------------------------------------------------
  // Utility: Safe URL Validation (Prevents javascript:/data: XSS)
  // ---------------------------------------------------------------------------
  function safeUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") return "";
    try {
      const parsed = new URL(rawUrl.trim());
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
      return parsed.toString();
    } catch {
      return "";
    }
  }

  // ---------------------------------------------------------------------------
  // Utility: HTML Entity Escaping (Prevents XSS)
  // ---------------------------------------------------------------------------
  function escapeHtml(str) {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // Event Listeners
  if (checkBtn) {
    checkBtn.addEventListener("click", runCheck);
  }

  if (hideCheckedBadgeSetting) {
    hideCheckedBadgeSetting.addEventListener("change", () => {
      if (hideCheckedBadgeSetting.checked) {
        hideCheckedBadge();
      }
    });
  }

  // Initialize
  updateCharCount();
})();
