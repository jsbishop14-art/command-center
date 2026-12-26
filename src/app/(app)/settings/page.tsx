import SettingsCards from "@/components/settings/Cards";
import { assistantView } from "@/lib/assistant/view";
import { budgetState } from "@/lib/builds/budget";
import { listProjects } from "@/lib/builds/projects";
import { getUpdatesStatus } from "@/lib/builds/updates";
import { gmailConnected, intakeAddress, intakeConnected, nudgeTemplate } from "@/lib/feeds/gmail";
import { googleRedirectUri } from "@/lib/feeds/google";
import { getZip, listFeeds } from "@/lib/feeds/store";
import { duetEnabled } from "@/lib/kanban/state";
import { tokenStatus } from "@/lib/kanban/tokens";
import { getScoringConfig, SCORING_FIELDS } from "@/lib/phone/config";
import { listSecretStatus } from "@/lib/secrets";
import { CATEGORIES } from "@/lib/settings/places";
import { shortcutTokenStatus } from "@/lib/shortcut";
import { getTouchIdleMinutes } from "@/lib/touch/settings";

export const dynamic = "force-dynamic";

// Settings (CC20): what is saved and what is still missing. Both logins see it. What only Josh may change is
// refused in the actions, not here (CLAUDE section 7).
export default function SettingsPage() {
  const view = assistantView();
  const budget = budgetState();
  const scoring = getScoringConfig();
  const shortcut = shortcutTokenStatus();
  const unfinished = new Set(view.features.filter((f) => f.on && f.setup.length).map((f) => f.key));
  return (
    <SettingsCards
      view={view}
      left={Object.fromEntries(CATEGORIES.map((c) => [c.key, c.features.filter((k) => unfinished.has(k)).length]))}
      secrets={listSecretStatus()}
      redirectUri={googleRedirectUri()}
      feeds={listFeeds().map((f) => ({ slug: f.slug, label: f.label, color: f.color, connectedAt: f.connectedAt }))}
      zip={getZip()}
      gmail={gmailConnected()}
      intake={{ connected: intakeConnected(), address: intakeAddress() }}
      template={nudgeTemplate()}
      shortcut={{ issued: shortcut.issued, createdAt: shortcut.createdAt }}
      tokens={tokenStatus()}
      duetOn={duetEnabled()}
      projects={listProjects()}
      budget={{ limit: budget.limit, warnPct: budget.warnPct }}
      touchIdle={getTouchIdleMinutes()}
      scoring={SCORING_FIELDS.map((f) => ({ key: f.key as string, label: f.label, value: scoring[f.key] as unknown as number }))}
      updates={getUpdatesStatus()}
    />
  );
}
