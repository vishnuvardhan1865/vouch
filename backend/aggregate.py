"""
Vouch Verdict Aggregation Engine (backend/aggregate.py)
-------------------------------------------------------
A deterministic, rule-based pure function that maps collected evidence
and consistency metrics to exactly one verdict: CORRECT, NOT_SURE, or WRONG.

Rules:
1. WRONG: When web search evidence directly contradicts the claim.
   Surfaces direct proof and a clear 'What seems to be correct' line.
2. CORRECT: When web search evidence corroborates the claim.
3. NOT_SURE: Only when search evidence is truly missing or inconclusive.
"""

from typing import List, Dict, Any, Tuple, Optional, Set
from . import config


def aggregate_verdict(
    evidence_items: List[Dict[str, Any]],
    consistency_agreement_ratio: float = 1.0,
    claim_type: str = "fact",
    judge_label: str = "insufficient",
    judge_reason: str = "",
    judge_correction: Optional[str] = None,
) -> Tuple[str, str, Optional[str]]:
    """
    Pure aggregation function.
    Returns: (verdict: str, reason: str, correction: Optional[str])

    verdict is strictly one of: 'CORRECT', 'NOT_SURE', 'WRONG'
    """
    # Count distinct domains
    supporting_domains: Set[str] = set()
    contradicting_domains: Set[str] = set()

    for item in evidence_items:
        domain = item.get("domain", "").strip().lower()
        if not domain:
            continue
        stance = item.get("stance", "insufficient").lower()
        if stance == "supports":
            supporting_domains.add(domain)
        elif stance == "contradicts":
            contradicting_domains.add(domain)

    # 1. WRONG: Direct contradiction found in web evidence
    if judge_label == "contradicts" or len(contradicting_domains) >= 1:
        reason = judge_reason or "Contradicted by credible independent web sources."
        return "WRONG", reason, judge_correction

    # 2. CORRECT: Supported by credible web evidence
    if judge_label == "supports" or len(supporting_domains) >= 1:
        reason = judge_reason or "Verified by independent web sources."
        return "CORRECT", reason, None

    # 3. NOT_SURE: Truly inconclusive or no credible evidence found
    fallback_reason = judge_reason if (judge_reason and judge_label != "insufficient") else "Couldn't verify right now"
    return "NOT_SURE", fallback_reason, None
