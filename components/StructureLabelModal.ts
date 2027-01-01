 
import { App, Modal, Setting } from 'obsidian';
import { runAsyncCallback } from '../utils/asyncCallback';
import { tr, trStructureLabel } from '../i18n';

export function openStructureLabelModal(
    app: App,
    type: 'Act' | 'Chapter',
    number: number,
    current: string,
    onSave: (label: string) => Promise<void>,
): void {
    const modal = new Modal(app);
    const label = trStructureLabel(`${type} ${number}`);
    modal.titleEl.setText(tr('Rename {label}', { label }));

    let value = current;
    new Setting(modal.contentEl)
        .setName(tr('Label'))
        .setDesc(tr('Display name for {label}. Leave blank to remove.', { label }))
        .addText(text => {
            text.setValue(current)
                .setPlaceholder(tr('E.g. The beginning'))
                .onChange(next => { value = next; });
            window.setTimeout(() => text.inputEl.focus(), 50);
        });

    const buttons = modal.contentEl.createDiv('structure-close-row');
    buttons.createEl('button', { text: tr('Save'), cls: 'mod-cta' }).addEventListener('click',  () => runAsyncCallback(async () => {
        await onSave(value);
        modal.close();
    }));
    buttons.createEl('button', { text: tr('Cancel') }).addEventListener('click', () => modal.close());
    modal.open();
}

 