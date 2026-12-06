import { createServer, type Server } from "node:http";

interface Message {
  role: string;
  content: string | null | { type: string }[];
  tool_calls?: { function: { name: string } }[];
}

function reply(message: object, finish = "stop") {
  return { choices: [{ message: { role: "assistant", ...message }, finish_reason: finish }] };
}

function toolCall(name: string, args: object) {
  return reply(
    {
      content: null,
      tool_calls: [
        {
          id: `call_${name}`,
          type: "function",
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    },
    "tool_calls",
  );
}

/**
 * A scripted OpenAI-compatible Chat Completions API (the format OpenCode Go uses):
 * reads the budget, proposes the expense from the question, then answers.
 */
const RECEIPT = {
  readable: true,
  merchant: "BIEDRONKA",
  date: null,
  total: "45.97",
  currency: "PLN",
  items: [
    { name: "Mleko", amount: "4.99" },
    { name: "Plyn do naczyn", amount: "40.98" },
  ],
  note: null,
};

function respond(body: { messages: Message[]; tools?: unknown[] }) {
  const first = body.messages.find((m) => m.role === "user")?.content;
  // The photo model: an image with the transcription instruction, answered as JSON.
  if (Array.isArray(first) && first.some((part) => part.type === "image_url")) {
    return reply({ content: `\`\`\`json\n${JSON.stringify(RECEIPT)}\n\`\`\`` });
  }
  if (!body.tools?.length) return reply({ content: "OK" });
  const question = String(body.messages.filter((m) => m.role === "user").at(-1)?.content ?? "");
  const fromReceipt = question.includes("Merchant: BIEDRONKA");
  const gift = question.includes("prezent");
  const toolMessages = body.messages.filter((m) => m.role === "tool");
  if (toolMessages.length === 0) return toolCall("get_budget_overview", {});
  if (toolMessages.length === 1) {
    const overview = JSON.parse(toolMessages[0]?.content ?? "{}") as {
      accounts: { id: string; onBudget: boolean }[];
      categoryGroups: { categories: { id: string; creditCardPayment?: boolean }[] }[];
    };
    if (gift) {
      const [group] = overview.categoryGroups as unknown as { id: string }[];
      return toolCall("propose_budget_changes", {
        summary: "Prezent: 700 zł w dwóch ratach",
        newCategories: [
          { ref: "c1", name: "Prezent dla mamy", groupId: group?.id, monthlyGoal: "350" },
        ],
        assignments: [
          { categoryRef: "c1", month: "2026-12", assigned: "350" },
          { categoryRef: "c1", month: "2027-01", assigned: "350" },
        ],
      });
    }
    const account = overview.accounts.find((a) => a.onBudget);
    const category = overview.categoryGroups
      .flatMap((g) => g.categories)
      .find((c) => !c.creditCardPayment);
    return toolCall("propose_transactions", {
      summary: fromReceipt ? "Zakupy z paragonu" : "Bilety do kina",
      transactions: [
        {
          accountId: account?.id,
          amount: fromReceipt ? "-45.97" : "-30",
          payee: fromReceipt ? "Biedronka Asystent" : "Kino Asystent",
          categoryId: category?.id,
        },
      ],
    });
  }
  if (gift) return reply({ content: "Proponuję nową kategorię na prezent, po 350 zł." });
  return reply({
    content: fromReceipt
      ? "Proponuję dodać zakupy z paragonu: 45,97 zł w Biedronce."
      : "Proponuję dodać wydatek 30 zł w Kinie. Zatwierdź kartę powyżej.",
  });
}

export async function startAssistantMock(port: number): Promise<Server> {
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
        res.writeHead(404).end();
        return;
      }
      if (req.headers.authorization !== "Bearer sk-e2e-key-0042") {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "bad key" } }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(respond(JSON.parse(raw))));
    });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return server;
}
