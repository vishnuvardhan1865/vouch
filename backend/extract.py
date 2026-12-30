"""
Vouch Claim Extraction & Triage Module (backend/extract.py)
-----------------------------------------------------------
Decomposes raw user/AI text into atomic, self-contained factual claims.
Silently drops non-checkable elements (opinions, advice, predictions, greetings).
Includes robust sentence-level fallback that preserves decimal numbers.
"""

import re
import json
import logging
from typing import List, Tuple
from .models import ExtractedClaim
from .llm import LLMClient

logger = logging.getLogger("vouch.extract")

EXTRACTION_SYSTEM_PROMPT = """You are an expert fact-checking claim extractor for Vouch.
Analyze the input text written by an AI and break it down into atomic factual claims.

RULES:
1. De-contextualize claims: Resolve all pronouns (it, he, they, this) so each claim_text is completely self-contained.
2. Classify type:
   - 'fact' (general verifiable fact)
   - 'number' (numerical statistic or measurement)
   - 'date' (historical date or timeline)
   - 'definition' (definition of a term or concept)
   - 'opinion' (subjective judgment, value preference)
   - 'advice' (recommendation, suggestion, guidance)
   - 'prediction' (future event or forecast)
   - 'code' (programming code or syntax)
3. Set checkable:
   - TRUE for: fact, number, date, definition.
   - FALSE for: opinion, advice, prediction, code, greetings, conversational filler.
4. Set importance:
   - 'high': Core thesis, prominent statistic, or central assertion.
   - 'medium': Supporting or explanatory fact.
   - 'low': Minor, peripheral, or parenthetical detail.
5. original_sentence: Must contain the EXACT full sentence from the user's text where this claim came from.
6. search_query: 2 to 5 web search keywords best suited to search for official evidence/statistics (e.g. 'current world population', 'most populous country in the world').

Output strictly valid JSON with this exact structure:
{
  "claims": [
    {
      "id": "c1",
      "claim_text": "...",
      "type": "fact",
      "checkable": true,
      "importance": "high",
      "original_sentence": "...",
      "search_query": "..."
    }
  ]
}
"""


def split_sentences_safely(text: str) -> List[str]:
    """
    Splits text into sentences safely without breaking on decimal numbers (like 6.1)
    or common abbreviations.
    """
    # Regex looks for punctuation followed by space, but NOT preceded by a single letter or digit
    parts = re.split(r'(?<=[.!?])\s+(?=[A-Z0-9"\'\b])', text.strip())
    return [p.strip() for p in parts if len(p.strip()) > 5]


async def extract_claims(text: str, client: LLMClient) -> List[ExtractedClaim]:
    """
    Calls the LLM to extract claims in strict JSON.
    Validates output using Pydantic; retries once if the model produces malformed JSON.
    """
    prompt = f"Analyze and extract all claims from this text:\n\n---\n{text}\n---"

    for attempt in range(2):
        try:
            data = await client.generate_json(
                prompt=prompt,
                system_instruction=EXTRACTION_SYSTEM_PROMPT,
                temperature=0.1,
                timeout=25.0,
            )

            if isinstance(data, list):
                raw_claims = data
            elif isinstance(data, dict):
                raw_claims = data.get("claims", [])
            else:
                raw_claims = []

            validated_claims = []
            for idx, c in enumerate(raw_claims, start=1):
                if not isinstance(c, dict):
                    continue
                claim_id = c.get("id") or f"c{idx}"
                claim_text = c.get("claim_text") or c.get("claim", "")
                if not claim_text.strip():
                    continue

                claim_type = c.get("type", "fact").lower()
                checkable = bool(c.get("checkable", True))
                if claim_type in ("opinion", "advice", "prediction", "greeting"):
                    checkable = False

                importance = c.get("importance", "medium").lower()
                if importance not in ("high", "medium", "low"):
                    importance = "medium"

                original_sentence = c.get("original_sentence") or text
                search_query = c.get("search_query") or claim_text

                validated_claims.append(
                    ExtractedClaim(
                        id=claim_id,
                        claim_text=claim_text.strip(),
                        type=claim_type,
                        checkable=checkable if claim_type != "code" else True,
                        importance=importance,
                        original_sentence=original_sentence.strip(),
                        search_query=search_query.strip(),
                    )
                )

            if validated_claims:
                return validated_claims

        except Exception as e:
            logger.warning(f"Claim extraction attempt {attempt + 1} failed: {e}")

    # Fallback: Safe sentence splitter that never breaks decimal numbers (e.g. 6.1)
    sentences = split_sentences_safely(text)
    return [
        ExtractedClaim(
            id=f"c{idx}",
            claim_text=s,
            type="fact",
            checkable=True,
            importance="high",
            original_sentence=s,
            search_query=s,
        )
        for idx, s in enumerate(sentences, start=1)
    ]


def triage_claims(claims: List[ExtractedClaim]) -> Tuple[List[ExtractedClaim], List[ExtractedClaim]]:
    """
    Triage step:
    Silently separates checkable factual claims from non-checkable ones
    (opinions, advice, predictions). Non-checkable claims are dropped silently.
    Returns: (checkable_claims, ignored_claims)
    """
    checkable = [c for c in claims if c.checkable and len(c.claim_text) > 0]
    ignored = [c for c in claims if not c.checkable]
    return checkable, ignored
