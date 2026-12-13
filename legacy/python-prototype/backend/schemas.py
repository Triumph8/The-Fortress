"""Request bodies. `*Update` models have all-optional fields for PATCH."""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field

ProjectStatus = Literal["active", "paused", "completed", "archived"]


class ConversationCreate(BaseModel):
    title: str = Field("New conversation", max_length=200)
    project_id: Optional[int] = None
    agent_id: Optional[int] = None


class ConversationUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=200)
    project_id: Optional[int] = None
    agent_id: Optional[int] = None
    archived: Optional[bool] = None


class MessageCreate(BaseModel):
    content: str = Field(..., min_length=1, max_length=50_000)


class ProjectCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    description: str = Field("", max_length=10_000)
    status: ProjectStatus = "active"


class ProjectUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = Field(None, max_length=10_000)
    status: Optional[ProjectStatus] = None


class KnowledgeCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=300)
    content: str = Field("", max_length=2_000_000)
    source: str = Field("", max_length=1000)
    doc_type: str = Field("note", max_length=50)
    tags: str = Field("", max_length=500)
    project_id: Optional[int] = None


class KnowledgeUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=300)
    content: Optional[str] = Field(None, max_length=2_000_000)
    source: Optional[str] = Field(None, max_length=1000)
    doc_type: Optional[str] = Field(None, max_length=50)
    tags: Optional[str] = Field(None, max_length=500)
    project_id: Optional[int] = None


class MemoryCreate(BaseModel):
    """A fact the user states directly — always stored as explicit."""
    content: str = Field(..., min_length=1, max_length=5000)
    category: str = Field("general", max_length=50)


class InferredMemoryCreate(BaseModel):
    content: str = Field(..., min_length=1, max_length=5000)
    category: str = Field("general", max_length=50)
    source_message_id: int
    confidence: float = Field(..., ge=0, le=1)


class MemoryUpdate(BaseModel):
    content: Optional[str] = Field(None, min_length=1, max_length=5000)
    category: Optional[str] = Field(None, max_length=50)


class AgentCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    description: str = Field("", max_length=2000)
    system_prompt: str = Field("", max_length=20_000)
    provider_id: Optional[int] = None
    model: str = Field("", max_length=200)
    temperature: float = Field(0.7, ge=0, le=2)
    enabled: bool = True


class AgentUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    description: Optional[str] = Field(None, max_length=2000)
    system_prompt: Optional[str] = Field(None, max_length=20_000)
    provider_id: Optional[int] = None
    model: Optional[str] = Field(None, max_length=200)
    temperature: Optional[float] = Field(None, ge=0, le=2)
    enabled: Optional[bool] = None


class ProviderCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    kind: str
    base_url: str = Field(..., min_length=1, max_length=500, pattern=r"^https?://")
    api_key_env: str = Field("", max_length=100, pattern=r"^[A-Za-z_][A-Za-z0-9_]*$|^$")
    default_model: str = Field("", max_length=200)
    enabled: bool = True


class ProviderUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    kind: Optional[str] = None
    base_url: Optional[str] = Field(None, min_length=1, max_length=500, pattern=r"^https?://")
    api_key_env: Optional[str] = Field(None, max_length=100, pattern=r"^[A-Za-z_][A-Za-z0-9_]*$|^$")
    default_model: Optional[str] = Field(None, max_length=200)
    enabled: Optional[bool] = None


class SettingUpdate(BaseModel):
    value: object = None
