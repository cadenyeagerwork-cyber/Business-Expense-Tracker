import { requirePageBusinessContext } from "@/server/pageAuth";
import { AppNav } from "@/components/AppNav";
import { McpKeysPanel } from "./McpKeysPanel";

export default async function McpSettingsPage() {
  const { businesses, activeBusiness } = await requirePageBusinessContext();

  return (
    <div className="app-shell">
      <AppNav businesses={businesses} activeId={activeBusiness.id} />
      <main className="app-main">
        <h1>MCP connector API keys</h1>
        <p className="muted">
          Use a key below as a bearer token against <code>/api/mcp</code> from Claude or ChatGPT&apos;s MCP
          connector settings. A key is tied to your account — every tool call is still checked against your actual
          business memberships. See the README for full setup instructions.
        </p>
        <McpKeysPanel />
      </main>
    </div>
  );
}
