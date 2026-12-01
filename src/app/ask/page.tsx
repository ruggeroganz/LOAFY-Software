import { PageHeader } from "@/components/ui";
import { readerConfigured } from "@/lib/connect/read-order";
import { Chat } from "./chat";

export const metadata = { title: "Ask" };

export default function AskPage() {
  const connected = readerConfigured();
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Ask">
        {connected
          ? "Ask a question in plain words. Answers come from the numbers in this app: stock, orders, sales, costs and supplier orders."
          : "Not connected yet. The assistant needs an Anthropic API key, added when the app goes live (see the README)."}
      </PageHeader>
      <Chat connected={connected} />
    </div>
  );
}
