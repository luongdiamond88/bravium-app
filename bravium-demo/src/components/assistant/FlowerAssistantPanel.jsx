// P06.2C — Read-only flower plan presentation.

function formatMoney(cents) {
  if (
    !Number.isSafeInteger(cents) ||
    cents < 0
  ) {
    return "Not specified";
  }

  return `$${(cents / 100).toFixed(2)}`;
}


export default function FlowerAssistantPanel({
  response,
}) {
  if (
    response?.intent !== "flower_assistant" ||
    !response.flower_request
  ) {
    return null;
  }

  const request = response.flower_request;

  const draft = request.draft;

  const plan = response.flower_plan;

  const options = Array.isArray(plan?.options)
    ? plan.options
    : [];

  const ready =
    response.capability_status === "flower_options_ready" &&
    plan?.status === "options_ready" &&
    plan?.is_mock === true &&
    options.length > 0;


  return (
    <section
      aria-label="Flower Assistant"
      className="mt-3 min-w-0 space-y-3 rounded-xl border border-[#a4f4d9]/25 bg-[#071210] p-3 text-sm text-[#bdeee0]"
    >

      {/* HEADER */}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-[#a4f4d9]">
          Flower Assistant
        </h3>

        <span className="rounded-full border border-yellow-400/30 bg-yellow-400/10 px-2 py-1 text-[10px] text-yellow-300">
          Simulation
        </span>
      </div>


      {/* REQUEST DETAILS */}

      {draft && (
        <div className="space-y-2 rounded-lg border border-[#a4f4d9]/10 bg-black/20 p-2 text-xs">

          <div className="flex justify-between gap-2">
            <span className="text-zinc-400">
              Recipient
            </span>

            <span className="min-w-0 break-words text-right capitalize">
              {draft.recipient || "Not specified"}
            </span>
          </div>

          <div className="flex justify-between gap-2">
            <span className="text-zinc-400">
              Maximum budget
            </span>

            <span className="font-semibold text-[#a4f4d9]">
              {formatMoney(draft.budget_cents)}
            </span>
          </div>

          {draft.flower && (
            <div className="flex justify-between gap-2">
              <span className="text-zinc-400">
                Flower
              </span>

              <span className="capitalize">
                {draft.flower}
              </span>
            </div>
          )}

          {draft.color && (
            <div className="flex justify-between gap-2">
              <span className="text-zinc-400">
                Color
              </span>

              <span className="capitalize">
                {draft.color}
              </span>
            </div>
          )}

        </div>
      )}


      {/* MATCHING MOCK OPTIONS */}

      {ready ? (
        <div className="space-y-3">

          <p className="text-xs text-zinc-400">
            {options.length} matching mock option(s)
          </p>

          {options.map((item) => (
            <article
              key={item.id}
              className="space-y-2 rounded-xl border border-[#a4f4d9]/20 bg-black/20 p-3"
            >

              <h4 className="break-words font-semibold text-[#a4f4d9]">
                {item.name}
              </h4>

              <div className="space-y-1 text-xs">

                <div className="flex justify-between gap-2">
                  <span className="text-zinc-400">
                    Flowers
                  </span>

                  <span className="tabular-nums">
                    {formatMoney(item.item_cents)}
                  </span>
                </div>

                <div className="flex justify-between gap-2">
                  <span className="text-zinc-400">
                    Delivery
                  </span>

                  <span className="tabular-nums">
                    {formatMoney(item.delivery_cents)}
                  </span>
                </div>

                <div className="flex justify-between gap-2">
                  <span className="text-zinc-400">
                    Tax
                  </span>

                  <span className="tabular-nums">
                    {formatMoney(item.tax_cents)}
                  </span>
                </div>

              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#a4f4d9]/15 pt-2">

                <span className="text-xs">
                  Estimated total
                </span>

                <span className="text-lg font-semibold tabular-nums text-[#a4f4d9]">
                  {formatMoney(item.total_cents)}
                </span>

              </div>

              <p className="text-xs text-zinc-400">
                USD · Mock Catalog
              </p>

              {Number.isSafeInteger(draft?.budget_cents) &&
                Number.isSafeInteger(item.total_cents) &&
                item.total_cents <= draft.budget_cents && (
                  <p className="text-xs text-[#a4f4d9]">
                    Within requested budget
                  </p>
                )}

            </article>
          ))}

          <p className="rounded-lg border border-yellow-400/20 bg-yellow-400/5 p-2 text-xs leading-relaxed text-yellow-200">
            Financial safety has not been checked.
            No order or payment was made.
          </p>

        </div>

      ) : (

        /* CLARIFICATION / NO MATCH */

        <div
          role="status"
          className="space-y-2 rounded-lg border border-yellow-400/20 bg-yellow-400/5 p-3"
        >
          <p className="font-medium text-yellow-300">
            {response.capability_status === "flower_no_match"
              ? "No matching option"
              : response.capability_status === "flower_needs_clarification"
                ? "Clarification required"
                : "Mock options unavailable"}
          </p>

          <p className="whitespace-pre-line break-words text-xs leading-relaxed text-zinc-300">
            {response.capability_status === "flower_options_ready"
              ? "The mock options could not be displayed. Please retry. No order or payment was made."
              : response.answer_text ||
                "Please rephrase your request. No order or payment was made."}
          </p>

        </div>

      )}

    </section>
  );
}