import { type ComponentProps, useState } from "react";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { act, render } from "../../../test/render";
import { ProviderModelsSection } from "./ProviderModelsSection";

vi.mock("../chat/GlobalVoiceInputIndicator", () => ({ GlobalVoiceInputIndicator: () => null }));

function section(props: Partial<ComponentProps<typeof ProviderModelsSection>>) {
  return (
    <ProviderModelsSection
      instanceId={ProviderInstanceId.make("claude")}
      driverKind={ProviderDriverKind.make("claude")}
      models={[]}
      customModels={[]}
      canManageCustomModels
      hiddenModels={[]}
      favoriteModels={[]}
      modelOrder={[]}
      onChange={async () => true}
      onHiddenModelsChange={() => {}}
      onFavoriteModelsChange={() => {}}
      onToggleFavorite={() => {}}
      onModelOrderChange={() => {}}
      {...props}
    />
  );
}

it("selects and resets a model's default effort through its popup", async () => {
  function EffortSettings() {
    const [effort, setEffort] = useState<{ id: string; value: string } | null>(null);
    return section({
      models: [
        {
          slug: "opus",
          name: "Opus",
          isCustom: false,
          capabilities: {
            optionDescriptors: [
              {
                id: "effort",
                type: "select",
                label: "Reasoning",
                options: [
                  { id: "high", label: "High" },
                  { id: "xhigh", label: "Extra High" },
                  { id: "ultrathink", label: "Ultrathink" },
                ],
                promptInjectedValues: ["ultrathink"],
              },
            ],
          },
        },
      ],
      defaultEfforts: effort ? { opus: effort } : {},
      onDefaultEffortChange: (_, next) => setEffort(next),
    });
  }
  await using screen = await render(<EffortSettings />);
  const trigger = screen.getByRole("combobox", { name: "Default effort for Opus" });
  await expect.element(trigger).toHaveTextContent("Provider default");
  await trigger.click();
  await expect
    .element(screen.getByRole("option", { name: "Ultrathink", exact: true }))
    .not.toBeInTheDocument();
  await screen.getByRole("option", { name: "Extra High", exact: true }).click();
  await expect.element(trigger).toHaveTextContent("Extra High");
  await trigger.click();
  await screen.getByRole("option", { name: "Provider default", exact: true }).click();
  await expect.element(trigger).toHaveTextContent("Provider default");
});

it("keeps custom model drafts until they save, so a failed save can be retried", async () => {
  const saves: Array<(saved: boolean) => void> = [];
  const onChange = () => new Promise<boolean>((resolve) => saves.push(resolve));
  const kept = { slug: "kept-model", name: "kept-model", capabilities: null };
  await using screen = await render(
    section({ onChange, models: [{ ...kept, isCustom: true }], customModels: [kept] }),
  );
  const addCustomModel = screen.getByRole("button", { name: "Add custom model" });
  const input = screen.getByRole("textbox");
  const add = screen.getByRole("button", { name: "Add", exact: true });

  await userEvent.click(addCustomModel);
  await userEvent.type(input, "my-model{Enter}");
  await expect.element(add).toBeDisabled();
  await userEvent.keyboard("{Enter}");
  expect(saves).toHaveLength(1);
  await act(() => saves[0]!(false));
  await expect.element(add).toBeEnabled();
  await expect.element(input).toHaveValue("my-model");

  await userEvent.click(add);
  await act(() => saves[1]!(true));
  await expect.element(input).not.toBeInTheDocument();

  // A save the user cancelled must not close the draft opened after it.
  await userEvent.click(addCustomModel);
  await userEvent.type(input, "other-model{Enter}");
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await userEvent.click(addCustomModel);
  await act(() => saves[2]!(true));
  await expect.element(add).toBeEnabled();

  await userEvent.click(screen.getByRole("button", { name: "More actions for kept-model" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Edit name and options" }));
  const displayName = screen.getByRole("textbox", { name: "Display name", exact: true });
  await expect.element(displayName).toHaveFocus();
  await userEvent.fill(displayName, "Renamed");
  await userEvent.click(screen.getByRole("button", { name: "Save", exact: true }));
  await act(() => saves[3]!(false));
  await expect.element(displayName).toHaveValue("Renamed");
  await userEvent.click(screen.getByRole("button", { name: "Save", exact: true }));
  await act(() => saves[4]!(true));
  await expect.element(displayName).not.toBeInTheDocument();
});

it("names the custom model field and links its error for screen readers", async () => {
  await using screen = await render(section({}));
  await userEvent.click(screen.getByRole("button", { name: "Add custom model" }));
  const input = screen.getByRole("textbox", { name: "Model ID" });
  await expect.element(input).not.toHaveAttribute("aria-invalid", "true");

  await userEvent.type(input, "{Enter}");
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Enter a model ID.");
  await expect.element(input).toHaveAttribute("aria-invalid", "true");
  await expect.element(input).toHaveAccessibleDescription("Enter a model ID.");
});

it("only cancels a custom model draft on a fresh, unmodified Escape", async () => {
  const model = { slug: "my-model", name: "my-model", capabilities: null };
  await using screen = await render(
    section({ models: [{ ...model, isCustom: true }], customModels: [model] }),
  );
  await userEvent.click(screen.getByRole("button", { name: "More actions for my-model" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Edit name and options" }));
  const displayName = screen.getByRole("textbox", { name: "Display name", exact: true });
  await userEvent.fill(displayName, "Renamed");
  await userEvent.click(screen.getByRole("button", { name: "Custom option" }));
  const type = screen.getByRole("combobox", { name: "Option type" });
  await userEvent.click(type);
  await expect.element(type).toHaveAttribute("aria-expanded", "true");

  await userEvent.keyboard("{Escape>2/}");
  await expect.element(type).toHaveAttribute("aria-expanded", "false");
  await userEvent.click(displayName);
  await userEvent.keyboard("{Shift>}{Escape}{/Shift}");
  await expect.element(displayName).toHaveValue("Renamed");
  await userEvent.keyboard("{Escape}");
  await expect.element(displayName).not.toBeInTheDocument();
});
