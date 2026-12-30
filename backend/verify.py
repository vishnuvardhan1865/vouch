"""
Vouch Verification Engine (backend/verify.py)
---------------------------------------------
Coordinates the full verification pipeline for individual claims:
1. SQLite Cache check (7-day TTL)
2. Web evidence retrieval (DuckDuckGo / Tavily + Wikipedia)
3. LLM Judge evaluating snippets directly and identifying contradictions
4. Rule-based aggregation (CORRECT / NOT_SURE / WRONG)
"""

import json
import logging
import asyncio
from typing import Dict, Any, List, Optional

from . import config
from . import db
from .models import ExtractedClaim, ClaimVerificationResult, SourceItem
from .llm import LLMClient
from .search import search_evidence, extract_domain
from .aggregate import aggregate_verdict

logger = logging.getLogger("vouch.verify")

JUDGE_SYSTEM_PROMPT = """You are an accurate, objective fact-checking judge for Vouch.
You will be given:
1. A factual claim.
2. Web search snippets (titles, URLs, and text excerpts).

YOUR TASK:
Examine the snippets and judge whether the claim is factually accurate according to reliable evidence.

RULES:
- If the snippets clearly CONTRADICT the claim (e.g. claim says population is 6.1 billion, but sources state 8+ billion; or claim says China is #1, but sources state India is #1; or claim says shrinking, but sources state growing):
  - "label": "contradicts"
  - "reason": State the exact contradiction clearly in one plain sentence.
  - "correction": State what is actually true according to the sources.
  - "best_source_url": The URL from the snippets proving the fact.
- If the snippets clearly SUPPORT the claim:
  - "label": "supports"
  - "reason": "Verified by independent web sources."
  - "correction": null
- If the claim is about a code snippet, compare it against a standard reference implementation. If the snippet contains logical errors (e.g., skipping numbers, wrong loop increments) that would cause incorrect results, label it as "contradicts" with an appropriate reason.
- If the evidence is insufficient to reach a conclusion:
  - "label": "insufficient"
  - "reason": "Couldn't verify right now"
  - "correction": null

Return strictly valid JSON:
{
  "label": "supports" | "contradicts" | "insufficient",
  "reason": "One plain sentence explaining why.",
  "best_source_url": "URL from snippets that best proves this, or empty",
  "correction": "What seems to be correct based on snippets, or null"
}
"""


async def judge_claim_evidence(
    claim: ExtractedClaim,
    snippets: List[Dict[str, str]],
    client: LLMClient
) -> Dict[str, Any]:
    """Submits claim and retrieved search snippets to the LLM judge."""
    if not snippets:
        return {
            "label": "insufficient",
            "reason": "Couldn't verify right now",
            "best_source_url": "",
            "correction": None,
        }

    formatted_snippets = []
    for idx, s in enumerate(snippets, start=1):
        formatted_snippets.append(
            f"[{idx}] Source: {s.get('title')}\nURL: {s.get('url')}\nExcerpt: {s.get('snippet')}\n"
        )
    snippets_text = "\n".join(formatted_snippets)

    prompt = f"Claim to verify:\n\"{claim.claim_text}\"\n\nSearch Snippets:\n{snippets_text}\n"

    try:
        data = await client.generate_json(
            prompt=prompt,
            system_instruction=JUDGE_SYSTEM_PROMPT,
            temperature=0.1,
            timeout=25.0,
        )
        label = data.get("label", "insufficient").lower()
        if label not in ("supports", "contradicts", "insufficient"):
            label = "insufficient"

        return {
            "label": label,
            "reason": data.get("reason", ""),
            "best_source_url": data.get("best_source_url", ""),
            "correction": data.get("correction"),
        }
    except Exception as e:
        logger.warning(f"Judge evaluation error for '{claim.claim_text}': {e}")
        return {
            "label": "insufficient",
            "reason": "Couldn't verify right now",
            "best_source_url": "",
            "correction": None,
        }


async def verify_single_claim(
    claim: ExtractedClaim,
    client: LLMClient
) -> ClaimVerificationResult:
    """
    Executes verification for a single claim:
    1. Cache lookup
    2. Web search (DuckDuckGo + Wikipedia)
    3. LLM Judge
    4. Aggregation & SQLite caching
    """
    claim_hash = db.compute_claim_hash(claim.claim_text)

    # 1. Cache Check
    cached = db.get_cached_claim(claim_hash)
    if cached:
        sources = [
            SourceItem(title=s.get("title", ""), url=s.get("url", ""))
            for s in cached.get("sources", [])
        ]
        return ClaimVerificationResult(
            id=claim.id,
            claim_text=claim.claim_text,
            original_sentence=claim.original_sentence,
            importance=claim.importance,
            verdict=cached["verdict"],
            reason=cached["reason"],
            sources=sources,
            correction=cached.get("correction"),
            is_cached=True,
            steps=["Cache hit: loaded result from SQLite cache."],
        )

    # 2. Live Verification
    steps = []  # track pipeline steps for frontend explanation
    steps.append("Cache miss: performing live verification.")
    try:
        # Step A: Search for evidence using query with fallback
        steps.append("Step A: Searching evidence.")
        search_query = getattr(claim, "search_query", None) or claim.claim_text
        snippets = await search_evidence(search_query, max_results=5)
        if not snippets and search_query != claim.claim_text:
            snippets = await search_evidence(claim.claim_text, max_results=5)

        # Step B: LLM Judge evaluation
        steps.append("Step B: Evaluating claim with LLM judge.")
        judge_result = await judge_claim_evidence(claim, snippets, client)

        # Format evidence items for rule-based aggregation
        evidence_items = []
        for s in snippets:
            evidence_items.append({
                "title": s.get("title", ""),
                "url": s.get("url", ""),
                "domain": s.get("domain", ""),
                "stance": judge_result["label"],
            })
        steps.append("Step C: Formatting evidence for aggregation.")
        # Step C: Aggregation
        verdict, reason, correction = aggregate_verdict(
            evidence_items=evidence_items,
            consistency_agreement_ratio=1.0,
            claim_type=claim.type,
            judge_label=judge_result["label"],
            judge_reason=judge_result["reason"],
            judge_correction=judge_result.get("correction"),
        )
        steps.append("Step D: Aggregating verdict.")
        # Sources to show user
        source_items = [
            SourceItem(title=s["title"], url=s["url"])
            for s in snippets[:3]
            if s.get("url")
        ]

        # Step D: Save result to SQLite Cache
        try:
            db.save_cached_claim(
                claim_hash=claim_hash,
                claim_text=claim.claim_text,
                verdict=verdict,
                reason=reason,
                sources=[{"title": s.title, "url": s.url} for s in source_items],
                correction=correction,
            )
        except Exception as e:
            logger.warning(f"Failed to cache claim '{claim.claim_text}': {e}")

        return ClaimVerificationResult(
            id=claim.id,
            claim_text=claim.claim_text,
            original_sentence=claim.original_sentence,
            importance=claim.importance,
            verdict=verdict,
            reason=reason,
            sources=source_items,
            correction=correction,
            is_cached=False,
            steps=steps,
        )

    except Exception as e:
        logger.warning(f"Verification error for claim '{claim.claim_text}': {e}")
        return ClaimVerificationResult(
            id=claim.id,
            claim_text=claim.claim_text,
            original_sentence=claim.original_sentence,
            importance=claim.importance,
            verdict="NOT_SURE",
            reason="Couldn't verify right now",
            sources=[],
            correction=None,
            is_cached=False,
            steps=steps,
        )
