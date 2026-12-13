import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic();

// 1. The definition: what Claude sees.
const tools: Anthropic.Tool[] = [
  {
    name: "search_flights",
    description: "Search for available flights to a destination on a specific date",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        destination: { type: "string" },
        date: { type: "string", format: "date" }
      },
      required: ["destination", "date"],
      additionalProperties: false
    }
  }
];

// 2. The implementation: what runs when Claude asks for the tool.
type SearchFlightsInput = { destination: string; date: string };

function searchFlights({ destination, date }: SearchFlightsInput) {
  // Stand-in for a real flight API.
  return [
    { flight: "AF 23", from: "JFK", to: destination, date, departs: "18:30", price_usd: 812 },
    { flight: "DL 264", from: "JFK", to: destination, date, departs: "21:05", price_usd: 745 }
  ];
}

// 3. The loop: call Claude, run any tools it asks for, send results back.
const messages: Anthropic.MessageParam[] = [
  { role: "user", content: "Help me plan a 7 day trip to Paris departing May 15, 2026." }
];
  
while (true) {
  const response = await client.messages.create({
    model: "claude-haiku-5-5",
    max_tokens: 16000,
    messages,
    tools,
    output_config: {
      format: {
        type: "json_schema",
        schema: {
          type: "object",
          properties: {
            summary: { type: "string" },
            next_steps: { type: "array", items: { type: "string" } },
            projected_cost: { type: "number" }
          },
          required: ["summary", "next_steps", "projected_cost"],
          additionalProperties: false
        }
      }
    }
  });

  // Send back the whole content, not just the text: the next request needs
  // the tool_use blocks (and any thinking blocks) that came with it.
  messages.push({ role: "assistant", content: response.content });

  if (response.stop_reason !== "tool_use") {
    console.log("Stop reason:", response.stop_reason);

    for (const block of response.content) {
      if (block.type === "text") console.log("Response:", block.text);
    }
    break;
  }

  const toolResults: Anthropic.ToolResultBlockParam[] = [];

  for (const block of response.content) {
    if (block.type !== "tool_use") continue;

    console.log(`Tool call: ${block.name}(${JSON.stringify(block.input)})`);

    if (block.name !== "search_flights") {
      toolResults.push({ type: "tool_result", tool_use_id: block.id, content: `Unknown tool: ${block.name}`, is_error: true });
      continue;
    }

    const flights = searchFlights(block.input as SearchFlightsInput);

    toolResults.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify(flights) });
  }

  // All results go back together in a single user message.
  messages.push({ role: "user", content: toolResults });
}
