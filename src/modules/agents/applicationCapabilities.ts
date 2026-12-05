import { POLICY_CAPABILITIES } from "@/modules/routing/engine/policyCapabilities";
import type { ChatToolName } from "./chatTypes";

/** JSON capability data for the planner; executable policy semantics stay shared with the compiler. */
export const APPLICATION_CAPABILITIES = {
  version: 1,
  policy: {
    executableFamilies: POLICY_CAPABILITIES,
    lifecycle: {
      activation: "Interpretation creates a draft only. Saving, activating, enabling or disabling a standing policy requires explicit application UI approval; no model tool performs these writes.",
      persistence: "An activated saved policy remains active until manually disabled. Explicit manual-disable lifetime and an otherwise identical standing rule have the same executable rule semantics.",
      interpretation: "Preserve the complete source wording, including manual lifecycle wording, in clause source. Supported manual lifecycle is application behavior, not an operational condition, releaseCondition, unresolved clause or unsupported qualifier. Do not create an additional executable clause for lifecycle alone.",
      unsupported: "Scheduled activation, automatic expiry, deadlines, durations and time-bounded applicability are unsupported. Preserve every such qualifier in conditions and unresolved; never silently turn a temporary rule into a standing one or compile only its supported part.",
      scope: "Standing saved policies and separate one-off constraints are different application scopes. Constraints passed to a resolve preview do not create or activate a saved policy.",
    },
    compilation: "All clauses and operational conditions must be supported and fully resolved before any executable rules are offered. Never partially compile or weaken the request.",
  },
  tools: {
    entity_summary: {
      arguments: [],
      meaning: "Read the exact server-verified selected entity records and their related delivery counts. Available when the request includes validated entity tags; it never mutates operational data.",
      results: ["scope='selected'; typed canonical reference identities, verified record fields, and bounded related delivery IDs with their full matching counts. Historical tag labels alone are not fresh verification."],
    },
    state_summary: {
      arguments: [],
      meaning: "Read current shared fleet totals, active saved policies, and separate one-off and effective constraints. Use for total hub/centre and vehicle counts, policy visibility, and fleet overview; it does not change state.",
      results: [
        "scope='shared'; totalHubs counts all hubs and centres, including offline ones; totalVehicles counts all fleet vehicles, including down ones. Also returns delivery status counts, down vehicle IDs, busiest hubs and system score. busiestHubs is only a sample of up to four hubs, not the fleet total.",
        "scheduledDeliveries counts parcels excluded from current dispatch because they are scheduled for a later date or held for return. They remain in deliveries but are excluded from the current-day status counts and affected-delivery results.",
        "activePolicies contains only active saved policies, each with id, original text and human-readable rules. Disabled saved policies are omitted. An empty array means no active saved policies, not that saved policies do not exist or that there are no one-off constraints.",
        "oneOffConstraints contains separate one-off rule descriptions; activeConstraints contains the effective rule descriptions from active saved policies and one-off constraints. Neither array is a list of saved policies.",
        "incidents contains id, label, type, source ('tomtom' or 'simulation') and lifecycle='active'. Simulation incidents in this shared result are persisted active disruptions, not hypothetical previews or genuine TomTom reports.",
      ],
    },
    list_deliveries: {
      arguments: ["status", "priority", "vehicleId", "hubId", "limit", "targets"],
      meaning: "Read matching deliveries by status, priority, assigned vehicle, hub and optional explicit delivery targets. Status defaults to affected unless explicit targets are provided with no status filter; limit defaults to 15 and must be an integer from 1 through 30.",
      results: ["Matching and shown counts, plus delivery rows with identity, priority, status, vehicle, hub, promise time, ETA or stranded status, and late minutes. Only shown rows are returned."],
    },
    explain_delivery: {
      arguments: ["deliveryId"],
      meaning: "Read the current status and verified explanation for one explicit catalog delivery.",
      results: ["Delivery row, at-hub state, units and a verified current-route explanation with attribution kind, modeled incident delay and contributing incident identities. Unrelated or fully absorbed incidents are not attributed; an already-late route can have no contributing incident. This is not a forecast of an unexecuted action."],
    },
    what_if: {
      arguments: ["templateId", "category", "vehicleId", "hubId"],
      meaning: "Preview one hypothetical disruption from a catalog template or an explicit category and its required vehicle or hub. Does not inject or persist the incident or apply a plan.",
      results: ["scope='preview', lifecycle='preview', incident display label, affected delivery information and, when available, baseline and candidate plan scores. This is hypothetical even if a label resembles a shared active incident."],
    },
    resolve: {
      arguments: ["targets", "preset", "extraPolicy"],
      meaning: "Preview corrective options for explicit catalog delivery IDs or all affected deliveries, under effective constraints and any fully supported extra policy interpretation. Does not apply an option or save its extra constraints.",
      results: ["Target count, preset, human-readable applied rules, candidate options, recommended option ID and sample proposed changes, or a note when there are no matching affected deliveries."],
    },
  } satisfies Record<ChatToolName, { arguments: readonly string[]; meaning: string; results: readonly string[] }>,
  resultAuthority: "Explicit scope, lifecycle and source fields determine whether a result is shared state, a preview, a persisted simulation or a genuine TomTom report. Display labels never override those fields. Tool failure is not a successful result.",
} as const;
