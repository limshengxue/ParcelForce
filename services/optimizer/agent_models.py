"""Version-one wire contracts; executable policy rules remain in TypeScript."""
import re
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, JsonValue, field_validator, model_validator


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


Priority = Literal[1, 2, 3]
Category = Literal["breakdown", "traffic", "flood", "hub_down"]
ToolName = Literal["state_summary", "entity_summary", "list_deliveries", "explain_delivery", "what_if", "resolve"]


class EntityReference(Contract):
    kind: Literal["incident", "delivery", "driver", "hub"]
    id: str = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$")
    label: str = Field(min_length=1, max_length=200)
    assignment: str | None = Field(default=None, min_length=1, max_length=200)

    @model_validator(mode="after")
    def assignment_identity(self) -> Self:
        if (self.kind == "driver") != (self.assignment is not None):
            raise ValueError("Only driver references require selection-time assignment identity")
        if self.kind != "driver" and "assignment" in self.model_fields_set:
            raise ValueError("Non-driver references must omit assignment")
        for value in (self.label, self.assignment):
            if value is not None and (not value.strip() or re.search(r"[\x00-\x1f\x7f]", value)):
                raise ValueError("Reference display evidence contains invalid characters")
        return self


class TextPart(Contract):
    type: Literal["text"]
    text: str = Field(max_length=4000)


class MentionPart(Contract):
    type: Literal["mention"]
    ref: EntityReference


MessagePart = Annotated[TextPart | MentionPart, Field(discriminator="type")]


def validate_parts(parts: list[MessagePart], content: str) -> None:
    if sum(isinstance(part, MentionPart) for part in parts) > 10:
        raise ValueError("At most ten tag occurrences are allowed")
    readable = "".join(part.text if isinstance(part, TextPart)
                       else f"@{part.ref.kind}:{part.ref.id} ({part.ref.label})" for part in parts)
    if readable != content or len(readable) > 4000:
        raise ValueError("Message text and reference parts do not match")


class ResolvedMention(Contract):
    ref: EntityReference
    record: dict[str, str | int | float | bool | None] = Field(max_length=40)
    relatedDeliveryIds: list[str] = Field(max_length=200)
    relatedDeliveryCount: int = Field(ge=0)

    @model_validator(mode="after")
    def bounded_evidence(self) -> Self:
        if self.record.get("id") != self.ref.id:
            raise ValueError("Resolved record identity must match its reference")
        if any(len(key) > 80 or isinstance(value, str) and len(value) > 2000 for key, value in self.record.items()):
            raise ValueError("Resolved record evidence is too large")
        ids = self.relatedDeliveryIds
        if len(set(ids)) != len(ids) or self.relatedDeliveryCount < len(ids) or any(not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}", identity) for identity in ids):
            raise ValueError("Related delivery evidence is invalid")
        return self


class EntitySummaryResult(Contract):
    scope: Literal["selected"]
    entities: list[ResolvedMention] = Field(min_length=1, max_length=90)

    @model_validator(mode="after")
    def unique_entities(self) -> Self:
        identities = [(entity.ref.kind, entity.ref.id) for entity in self.entities]
        if len(set(identities)) != len(identities):
            raise ValueError("Entity overview contains repeated identities")
        return self


class PolicyClause(Contract):
    kind: Literal["weight", "priority_boost", "preserve_assignment", "exclude_vehicles", "minimum_speed", "maximum_load", "no_hub_redirect", "maximum_changes", "unresolved"]
    source: str = Field(min_length=1, max_length=4000)
    priority: Priority | None
    deliveryIds: list[str] = Field(max_length=200)
    vehicleIds: list[str] = Field(max_length=200)
    term: Literal["D", "C", "G", "R"] | None
    value: float | None
    unit: Literal["multiplier", "fraction", "speed_factor", "parcels"] | None
    driverReference: Literal["original", "current", "unspecified"] | None
    releaseCondition: Literal["original_vehicle_down", "none", "unspecified"] | None
    changeScope: Literal["driver_or_hub", "driver_only", "hub_only"] | None
    conditions: list[str] = Field(max_length=20)


class PolicyInterpretation(Contract):
    clauses: list[PolicyClause] = Field(max_length=20)
    clarifications: list[str] = Field(max_length=1)
    unresolved: list[str] = Field(max_length=20)


class VehicleEntity(Contract):
    id: str
    driver: str
    speedFactor: float


class HubEntity(Contract):
    id: str
    name: str


class DeliveryEntity(Contract):
    id: str
    priority: Priority
    vehicleId: str
    origVehicleId: str


class PolicyEntities(Contract):
    vehicles: list[VehicleEntity] = Field(max_length=1000)
    hubs: list[HubEntity] = Field(max_length=1000)
    deliveries: list[DeliveryEntity] = Field(max_length=10000)


class AgentToolArgs(Contract):
    deliveryId: str | None
    targets: Literal["all_affected"] | list[str] | None
    status: Literal["affected", "ok", "delayed", "critical"] | None
    priority: Priority | None
    vehicleId: str | None
    hubId: str | None
    limit: int | None = Field(ge=1, le=30)
    preset: Literal["balanced", "speed", "cost"] | None
    category: Category | None
    templateId: str | None
    extraPolicy: PolicyInterpretation | None


class AgentTool(Contract):
    name: ToolName
    args: AgentToolArgs

    @model_validator(mode="after")
    def exact_arguments(self) -> Self:
        allowed = {
            "state_summary": set(),
            "entity_summary": set(),
            "list_deliveries": {"targets", "status", "priority", "vehicleId", "hubId", "limit"},
            "explain_delivery": {"deliveryId"},
            "what_if": {"category", "templateId", "vehicleId", "hubId"},
            "resolve": {"targets", "preset", "extraPolicy"},
        }[self.name]
        supplied = {key for key, value in self.args.model_dump().items() if value is not None}
        if supplied - allowed:
            raise ValueError("Arguments are not applicable to this tool")
        a = self.args
        if self.name == "explain_delivery" and not a.deliveryId:
            raise ValueError("explain_delivery needs an explicit deliveryId")
        if self.name == "resolve" and (a.targets is None or a.targets == []):
            raise ValueError("resolve needs explicit targets or all_affected")
        if self.name == "list_deliveries" and self.args.targets is not None:
            if not isinstance(self.args.targets, list) or not 1 <= len(self.args.targets) <= 200:
                raise ValueError("Delivery list targets must be explicit bounded delivery IDs")
        if self.name == "what_if":
            if a.templateId:
                if a.vehicleId or a.hubId:
                    raise ValueError("Choose a catalog template or an explicit incident target, not both")
            elif a.category == "breakdown":
                if not a.vehicleId or a.hubId:
                    raise ValueError("A breakdown needs exactly one vehicle")
            elif a.category in ("traffic", "flood", "hub_down"):
                if not a.hubId or a.vehicleId:
                    raise ValueError("This incident needs exactly one hub")
            else:
                raise ValueError("what_if needs a catalog template or category and target")
        return self


class AgentPlan(Contract):
    version: Literal[1]
    route: Literal["policy", "fleet", "clarify", "unsupported"]
    policy: PolicyInterpretation | None
    tools: list[AgentTool] = Field(max_length=4)
    question: str | None = Field(max_length=1000)
    message: str | None = Field(max_length=2000)

    @model_validator(mode="after")
    def consistent_route(self) -> Self:
        if self.route == "policy":
            if self.policy is None or self.tools or self.question is not None:
                raise ValueError("A policy route needs full intent and no fleet tools or separate question")
        elif self.policy is not None:
            raise ValueError("Only the policy route carries policy intent")
        if self.route == "fleet":
            if not self.tools or self.question is not None:
                raise ValueError("A fleet route needs tools and no clarification question")
        elif self.tools:
            raise ValueError("Only the fleet route can call tools")
        if self.route == "clarify":
            if not self.question or not self.question.strip():
                raise ValueError("Ask one specific clarification question")
        elif self.question is not None:
            raise ValueError("Only the clarification route carries a question")
        if self.route == "unsupported" and not self.message:
            raise ValueError("Explain the unsupported request")
        return self


class AgentPlanResponse(Contract):
    version: Literal[1]
    model: str
    plan: AgentPlan


class HistoryMessage(Contract):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=4000)
    parts: list[MessagePart] | None = Field(default=None, max_length=128)

    @model_validator(mode="after")
    def consistent_parts(self) -> Self:
        if "parts" in self.model_fields_set:
            if self.parts is None:
                raise ValueError("Omit parts for legacy text-only messages")
            validate_parts(self.parts, self.content)
        return self


class Clarification(Contract):
    request: str = Field(min_length=1, max_length=4000)
    answers: list[str] = Field(max_length=8)
    question: str = Field(min_length=1, max_length=1000)
    requestParts: list[MessagePart] | None = Field(default=None, max_length=128)
    answerParts: list[list[MessagePart]] | None = Field(default=None, max_length=8)

    @model_validator(mode="after")
    def consistent_parts(self) -> Self:
        if "requestParts" in self.model_fields_set:
            if self.requestParts is None:
                raise ValueError("Omit absent clarification request parts")
            validate_parts(self.requestParts, self.request)
        if "answerParts" in self.model_fields_set:
            if self.answerParts is None or len(self.answerParts) != len(self.answers):
                raise ValueError("Clarification answer parts must align with answers")
            for parts, answer in zip(self.answerParts, self.answers):
                if len(parts) > 128:
                    raise ValueError("Too many clarification answer parts")
                validate_parts(parts, answer)
        return self

    @field_validator("answers")
    @classmethod
    def bounded_answers(cls, answers: list[str]) -> list[str]:
        if any(len(answer) > 4000 for answer in answers):
            raise ValueError("Clarification answer is too long")
        return answers


class IncidentTemplate(Contract):
    id: str
    category: Category
    label: str


class PlanInput(Contract):
    version: Literal[1]
    request: str = Field(min_length=1, max_length=4000)
    history: list[HistoryMessage] = Field(max_length=12)
    clarification: Clarification | None
    entities: PolicyEntities
    capabilities: JsonValue
    incidentTemplates: list[IncidentTemplate] = Field(max_length=100)
    resolvedMentions: list[ResolvedMention] = Field(default_factory=list, max_length=90)
    mentionOverview: bool = False
    responseLanguage: Literal["en"] | None = None

    @model_validator(mode="after")
    def bounded_context(self) -> Self:
        if sum(len(message.content) for message in self.history) > 24000:
            raise ValueError("Recent conversation text exceeds its context budget")
        identities = [(mention.ref.kind, mention.ref.id) for mention in self.resolvedMentions]
        if len(set(identities)) != len(identities) or self.mentionOverview and not 1 <= len(identities) <= 10:
            raise ValueError("Selected context must contain unique verified identities")
        return self


class ToolResult(Contract):
    id: str
    tool: ToolName
    result: JsonValue
    error: str | None = Field(default=None, max_length=2000)

    @model_validator(mode="after")
    def entity_summary_contract(self) -> Self:
        if self.tool == "entity_summary" and self.error is None:
            EntitySummaryResult.model_validate(self.result)
        return self


class NarrateInput(Contract):
    version: Literal[1]
    request: str = Field(min_length=1, max_length=40000)
    results: list[ToolResult] = Field(min_length=1, max_length=4)
    unsupported: str | None = Field(max_length=2000)
    resolvedMentions: list[ResolvedMention] = Field(default_factory=list, max_length=90)
    mentionOverview: bool = False
    responseLanguage: Literal["en"] | None = None

    @model_validator(mode="after")
    def overview_coverage(self) -> Self:
        if self.mentionOverview:
            if not 1 <= len(self.resolvedMentions) <= 10 or len(self.results) != 1 or self.results[0].tool != "entity_summary" or self.results[0].error is not None:
                raise ValueError("An overview requires a successful selected-entity result")
            summary = EntitySummaryResult.model_validate(self.results[0].result)
            if summary.entities != self.resolvedMentions:
                raise ValueError("An overview must cover exactly every verified selection")
        return self


class NarrationOutput(Contract):
    version: Literal[1]
    answer: str = Field(min_length=1, max_length=2000)

    @field_validator("answer")
    @classmethod
    def bounded_answer(cls, answer: str) -> str:
        if not answer.strip() or len(answer.split()) > 120:
            raise ValueError("Answer must contain between one and 120 words")
        return answer


class AgentNarrationResponse(NarrationOutput):
    model: str
