"""Private heading contracts: saved visible text in, a display-only title out."""
import unicodedata
from typing import Literal

from pydantic import Field, field_validator

from agent_models import Contract


class HeadingMessage(Contract):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=2000)


class HeadingInput(Contract):
    # SQL chooses either the first user message or the latest five completed pairs.
    messages: list[HeadingMessage] = Field(min_length=1, max_length=10)


class HeadingJob(Contract):
    id: str
    threadId: str
    revision: int = Field(ge=1)
    messages: list[HeadingMessage] = Field(min_length=1, max_length=10)

    @field_validator("messages", mode="before")
    @classmethod
    def bound_saved_text(cls, messages):
        # Do not ship full archived messages or result-card payloads to the model.
        if isinstance(messages, list):
            return [
                {"role": message.get("role"), "content": message["content"][:2000]}
                if isinstance(message, dict) and isinstance(message.get("content"), str)
                else message
                for message in messages
            ]
        return messages


class HeadingOutput(Contract):
    heading: str = Field(min_length=1, max_length=80)

    @field_validator("heading")
    @classmethod
    def plain_single_line(cls, heading: str) -> str:
        if (not heading.strip() or any(unicodedata.category(char) in {"Cc", "Cf", "Zl", "Zp"} for char in heading)
                or any(char in heading for char in "<>`")):
            raise ValueError("Heading must be short, single-line plain text")
        return heading.strip()


class HeadingGenerationError(Exception):
    """A single model attempt failed; only new conversation activity may retry."""
