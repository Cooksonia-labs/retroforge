/*
 * A stand-in for @anthropic-ai/claude-agent-sdk.
 *
 * Not a mock that records calls and returns nothing: it actually DRIVES the
 * tool handlers forge registered, from a script of calls given in
 * FORGE_FAKE_SCRIPT. So a test using it exercises the real jail, the real
 * write, the real build invocation and the real description.md -- everything
 * except the model deciding what to do.
 *
 * That is what makes the parity claim provable. With a fixed script in place of
 * a non-deterministic model, the two agent paths must produce byte-identical
 * games, which is a real equivalence rather than a weakened one.
 *
 * It lives in test/ and is loaded by path (FORGE_SDK_MODULE), so `make test`
 * and CI need no npm install and no credential.
 */

export const captured = {
    prompt: null,
    options: null,
    serverOptions: null,
    toolDefs: [],
    calls: [],
};

export function reset() {
    captured.prompt = null;
    captured.options = null;
    captured.serverOptions = null;
    captured.toolDefs = [];
    captured.calls = [];
}

export function tool(name, description, inputSchema, handler, extras) {
    return { name, description, inputSchema, handler, extras };
}

export function createSdkMcpServer(options) {
    captured.serverOptions = options;
    captured.toolDefs = options.tools ?? [];
    return { type: 'sdk', name: options.name, instance: { __fake: true } };
}

/*
 * The script is a list of {tool, args}. Anything the handlers return is kept so
 * a test can assert on what the agent "saw" -- a refusal message, a compiler
 * log, the build budget running out.
 */
function script() {
    const raw = process.env.FORGE_FAKE_SCRIPT;
    return raw ? JSON.parse(raw) : [];
}

function terminal() {
    const raw = process.env.FORGE_FAKE_RESULT;
    if (raw) {
        return JSON.parse(raw);
    }
    return {
        type: 'result',
        subtype: 'success',
        is_error: false,
        num_turns: 7,
        total_cost_usd: 0.42,
        /* THE SAME usage BOTH FAKES REPORT, and it has to be identical or the
         * parity test cannot see the field at all. Before Prompt 28 neither
         * fake carried one, so `tokens` was null on both sides and the
         * game.json comparison passed without ever comparing it -- a vacuous
         * pass of exactly the kind this suite exists to catch. */
        usage: {
            input_tokens: 2,
            output_tokens: 4,
            cache_read_input_tokens: 0,
            cache_creation_input_tokens: 38924,
            server_tool_use: { web_search_requests: 0 },
            cache_creation: { ephemeral_1h_input_tokens: 38924 },
        },
        session_id: 'fake-session',
        permission_denials: [],
        stop_reason: null,
        terminal_reason: 'completed',
        result: 'Done: the game is built and described.',
        uuid: 'fake-uuid',
    };
}

export async function* query({ prompt, options }) {
    captured.prompt = prompt;
    captured.options = options;

    for (const step of script()) {
        const def = captured.toolDefs.find((t) => t.name === step.tool);
        if (!def) {
            throw new Error(`fake-sdk: the script calls ${step.tool}, which forge did not register`);
        }
        const result = await def.handler(step.args ?? {}, {});
        captured.calls.push({
            tool: step.tool,
            isError: result?.isError === true,
            text: result?.content?.[0]?.text ?? '',
        });
        yield { type: 'assistant', message: { content: [{ type: 'text', text: `called ${step.tool}` }] } };
    }

    yield terminal();
}
