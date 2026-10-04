import { InstrumentKindSchema, SuggestedPlanTaskSchema } from '@munda/contracts';
import { z } from 'zod';
import type {
  FollowUpSuggestionContext,
  InstrumentPlanSuggestionContext,
  PlanCompletionInsightContext,
} from './context.js';

const instrumentSuggestionResponse = z.object({
  suggestions: z
    .array(
      z.object({
        planTitle: z.string().min(1),
        title: z.string().min(1),
        reason: z.string().min(1),
        trigger: z.string().min(1),
        instrumentKind: InstrumentKindSchema,
        suggestedPlace: z.string().min(1),
        reportPrompt: z.string().min(1),
      }),
    )
    .max(3),
});

export async function suggestInstrumentPlans(context: InstrumentPlanSuggestionContext) {
  const established = context.establishedInstruments;
  if (!established.length) return [];
  const apiKey = process.env.MUNDA_AI_API_KEY ?? process.env.GROQ_API_KEY;
  const provider = process.env.MUNDA_AI_PROVIDER ?? (apiKey ? 'groq' : 'disabled');
  if (provider === 'disabled' || !apiKey) return [];
  const model = process.env.MUNDA_AI_MODEL ?? 'openai/gpt-oss-120b';
  const base = process.env.MUNDA_AI_BASE_URL ?? 'https://api.groq.com/openai/v1';
  const response = await fetch(`${base.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    signal: AbortSignal.timeout(20_000),
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_completion_tokens: 900,
      messages: [
        {
          role: 'system',
          content: `Return JSON only with a suggestions array containing at most 3 monitoring plans. Each item requires planTitle, title, reason, trigger, instrumentKind, suggestedPlace and reportPrompt. Use only established instrument kinds (${established.join(', ')}) and supplied existing places. Never suggest rainfall monitoring without rain-gauge or root-zone monitoring without root-zone-probe. Rainy-season onset always requires planner confirmation. Do not invent measurements, events, places, completed work or agronomic facts. Suggestions remain drafts requiring planner review.`,
        },
        {
          role: 'user',
          content: JSON.stringify(context),
        },
      ],
      response_format: { type: 'json_object' },
    }),
  });
  if (!response.ok) throw new Error(`AI provider returned ${response.status}`);
  const body = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const parsed = instrumentSuggestionResponse.parse(
    JSON.parse(body.choices?.[0]?.message?.content ?? '{"suggestions":[]}'),
  );
  const allowedPlaces = new Set(context.places);
  return parsed.suggestions
    .filter(
      (suggestion) =>
        established.includes(suggestion.instrumentKind) &&
        allowedPlaces.has(suggestion.suggestedPlace),
    )
    .map((suggestion) => ({
      ...suggestion,
      provenance: [
        `farm-profile-v${context.farm.version}`,
        `planner-setup-v${context.setupVersion}`,
        `ai-provider:${provider}`,
        `ai-model:${model}`,
        ...context.completedInstrumentTaskIds.map((id) => `reviewed-task:${id}`),
      ],
    }));
}

export const followUpResponse = z.object({
  suggestion: z
    .object({
      planTitle: z.string().trim().min(1).max(180),
      goalStatement: z.string().trim().min(1).max(1000),
      reason: z.string().trim().min(1).max(2000),
      tasks: z
        .array(SuggestedPlanTaskSchema.omit({ decision: true, taskId: true }))
        .min(1)
        .max(5),
    })
    .superRefine((plan, ctx) => {
      const seen = new Set<string>();
      for (const task of plan.tasks) {
        if (seen.has(task.id) || task.dependsOn.some((id) => !seen.has(id)))
          ctx.addIssue({
            code: 'custom',
            message: 'Task IDs must be unique and dependencies must refer to earlier tasks',
          });
        seen.add(task.id);
      }
    })
    .nullable(),
});

export class AIProviderUnavailableError extends Error {}

export async function suggestFollowUpFromReview(context: FollowUpSuggestionContext | null) {
  const configured = aiConfiguration();
  if (!configured)
    throw new AIProviderUnavailableError('AI follow-up evaluation is not configured.');
  if (!context) return null;
  const response = await fetch(`${configured.base}/chat/completions`, {
    method: 'POST',
    signal: AbortSignal.timeout(20_000),
    headers: { authorization: `Bearer ${configured.apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: configured.model,
      temperature: 0,
      max_completion_tokens: 1800,
      messages: [
        {
          role: 'system',
          content: `Help an expert planner improve their model of this farm. The reviewed observation is the trigger, but use the supplied related history, task, plan, validated insights and active tasks to reason about what is known and uncertain.
Return JSON {"suggestion":null} if no useful work is warranted or active tasks already cover it. Otherwise return {"suggestion":{"planTitle":"...", "goalStatement":"...", "reason":"...", "tasks":[...]}}.
Evidence grounds the plan goal. Remaining uncertainties determine the tasks. Propose 1 to 5 bounded, separately actionable tasks, not one long investigation checklist. Do not force multiple tasks when one suffices.
Each task requires id (short unique key), title, uncertainty (the gap this task resolves and the decision it supports), suggestedPlace (exactly the supplied observation place), trigger (when warranted), reportPrompt (practical voice-and-photo evidence guidance), dependsOn (IDs of earlier tasks, or []).
Use dependencies when later work requires reviewed findings from earlier tasks. Do not guess revisit intervals or create automatic scheduling. Keep related photos and comparisons within one inspection task; distinguish investigation of extent, missing historical context and change over time only when justified.
Separate reported facts from hypotheses; do not invent progression, causes, urgency, yield loss, diagnoses or treatments. Do not request percentages without a feasible sampling method. Do not ask again for supplied information. Do not assume instruments, markers or expertise. No structured operator forms: the planner will record human voice instructions requesting a voice response and evidence photos.
Be concise for an expert planner. Reason explains how the new evidence changes or challenges existing understanding, including contradictions. No external facts or citations may be fabricated. Plan and tasks require human decisions and approval.`,
        },
        {
          role: 'user',
          content: JSON.stringify(context),
        },
      ],
      response_format: { type: 'json_object' },
    }),
  });
  if (!response.ok) throw new Error(`AI provider returned ${response.status}`);
  const body = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const parsed = followUpResponse.parse(JSON.parse(body.choices?.[0]?.message?.content ?? ''));
  if (parsed.suggestion?.tasks.some((task) => task.suggestedPlace !== context.place))
    throw new Error('AI follow-up must use the observation place');
  return parsed.suggestion
    ? {
        ...parsed.suggestion,
        tasks: parsed.suggestion.tasks.map((task) => ({
          ...task,
          decision: 'undecided' as const,
          taskId: null,
        })),
        title: parsed.suggestion.tasks[0]!.title,
        trigger: parsed.suggestion.tasks[0]!.trigger,
        suggestedPlace: context.place,
        reportPrompt: parsed.suggestion.tasks[0]!.reportPrompt,
        instrumentKind: null,
        provenance: [
          `farm-profile-v${context.farm.version}`,
          `confirmed-submission:${context.submissionId}`,
          ...context.recentEvidence.map((item) => `context-submission:${item.submissionId}`),
          ...context.validatedInsights.map((item) => `validated-insight:${item.id}`),
          ...(context.plan ? [`context-plan:${context.plan.id}`] : []),
          ...context.activeTasks.map((item) => `context-task:${item.id}`),
          `ai-provider:${configured.provider}`,
          `ai-model:${configured.model}`,
        ],
      }
    : null;
}

const planInsightResponse = z.object({
  title: z.string().min(1),
  summary: z.string().min(1),
});

export async function generatePlanCompletionInsight(context: PlanCompletionInsightContext | null) {
  const configured = aiConfiguration();
  if (!configured) return null;
  if (!context) return null;
  const response = await fetch(`${configured.base}/chat/completions`, {
    method: 'POST',
    signal: AbortSignal.timeout(20_000),
    headers: { authorization: `Bearer ${configured.apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: configured.model,
      temperature: 0,
      max_completion_tokens: 700,
      messages: [
        {
          role: 'system',
          content:
            'Summarise the accumulated human-confirmed evidence for this completed farm plan. Return JSON with title and summary only. Do not infer beyond the supplied reports. The result remains a draft for planner validation.',
        },
        { role: 'user', content: JSON.stringify(context) },
      ],
      response_format: { type: 'json_object' },
    }),
  });
  if (!response.ok) throw new Error(`AI provider returned ${response.status}`);
  const body = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return planInsightResponse.parse(JSON.parse(body.choices?.[0]?.message?.content ?? '{}'));
}

function aiConfiguration() {
  const apiKey = process.env.MUNDA_AI_API_KEY ?? process.env.GROQ_API_KEY;
  const provider = process.env.MUNDA_AI_PROVIDER ?? (apiKey ? 'groq' : 'disabled');
  if (provider === 'disabled' || !apiKey) return null;
  return {
    apiKey,
    provider,
    model: process.env.MUNDA_AI_MODEL ?? 'openai/gpt-oss-120b',
    base: (process.env.MUNDA_AI_BASE_URL ?? 'https://api.groq.com/openai/v1').replace(/\/$/, ''),
  };
}
