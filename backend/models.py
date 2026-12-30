"""
Vouch Data Models (backend/models.py)
-------------------------------------
Pydantic schemas used for request validation, structured LLM outputs,
and API responses.
"""

from typing import List, Optional
from pydantic import BaseModel, Field


class SourceItem(BaseModel):
    """Represents a web source retrieved during evidence gathering."""
    title: str = Field(..., description="Page or article title")
    url: str = Field(..., description="Absolute URL of the source")
    snippet: Optional[str] = Field(None, description="Relevant excerpt from the page")


class ExtractedClaim(BaseModel):
    """
    Represents an atomic claim extracted from the user's input text.
    Opinions and advice are flagged checkable=False and silently ignored.
    """
    id: str = Field(..., description="Unique claim identifier, e.g. 'c1'")
    claim_text: str = Field(
        ...,
        description="Self-contained factual claim with pronouns resolved"
    )
    type: str = Field(
        ...,
        description="One of: fact, number, date, definition, opinion, advice, prediction, code"
    )
    checkable: bool = Field(
        ...,
        description="True only if this is an objective, verifiable factual statement"
    )
    importance: str = Field(
        ...,
        description="high (central claim), medium, or low (minor detail)"
    )
    original_sentence: str = Field(
        ...,
        description="The exact sentence in the user's input text that generated this claim"
    )
    search_query: Optional[str] = Field(
        None,
        description="Optimized 2-5 keyword search query for web search engines"
    )


class ExtractedClaimList(BaseModel):
    """Wrapper used for structured JSON output from LLM during claim extraction."""
    claims: List[ExtractedClaim]


class ClaimVerificationResult(BaseModel):
    """The final verification outcome for a single checkable claim.
    Includes step‑by‑step explanations of the verification pipeline."""
    id: str
    claim_text: str
    original_sentence: str
    importance: str
    verdict: str  # 'CORRECT' | 'NOT_SURE' | 'WRONG'
    reason: str
    sources: List[SourceItem] = Field(default_factory=list)
    correction: Optional[str] = None
    is_cached: bool = False
    steps: List[str] = Field(default_factory=list)  # explanations of each backend step


class CheckRequest(BaseModel):
    """Payload sent by the frontend to start verification."""
    text: str = Field(..., max_length=6000, description="Pasted AI answer to check")
    question: Optional[str] = Field(None, max_length=1000, description="Optional user question")
    detector_enabled: bool = Field(True, description="Wrong answer detector toggle")


class FeedbackRequest(BaseModel):
    """Payload sent when a user clicks 'Was this flag correct? Yes / No'."""
    session_id: Optional[str] = None
    claim_text: str
    assigned_verdict: str
    user_agreed: bool
    feedback_notes: Optional[str] = None
