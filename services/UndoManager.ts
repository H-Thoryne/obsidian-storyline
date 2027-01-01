/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion -- Obsidian's API surface and several untyped third-party libraries force dynamic dispatch; floating promises are intentional in DOM/event handlers; matching enable at end of file */
import { App, TFile, Notice } from 'obsidian';
import { Scene } from '../models/Scene';
import { MetadataParser } from './MetadataParser';
import { tr } from '../i18n';

/**
 * Types of undoable actions
 */
type UndoActionType = 'update' | 'create' | 'delete';

/**
 * Domain that the action belongs to — drives which manager re-applies changes.
 */
type UndoDomain = 'scene' | 'character' | 'location';

/**
 * A single undoable action.
 */
interface UndoAction {
    type: UndoActionType;
    /** Which domain this action belongs to */
    domain: UndoDomain;
    /** Human-readable description (e.g. "Update status of 'The Red Door'") */
    label: string;
    filePath: string;
    /** For 'update': the field values *before* the change */
    oldValues?: Record<string, unknown>;
    /** For 'update': the field values *after* the change */
    newValues?: Record<string, unknown>;
    /** For 'delete': full file content so we can re-create the file */
    fileContent?: string;
    /** For 'create': we store the content so undo can delete, redo can re-create */
    createdContent?: string;
}

const MAX_STACK = 50;

/**
 * Manages an undo/redo stack for scene operations.
 *
 * Usage:
 *  - Before an update:  `undoManager.recordUpdate(filePath, oldSnap, newUpdates, label)`
 *  - Before a delete:   `undoManager.recordDelete(filePath, fileContent, label)`
 *  - After a create:    `undoManager.recordCreate(filePath, fileContent, label)`
 *  - Undo:              `await undoManager.undo()`
 *  - Redo:              `await undoManager.redo()`
 */
export class UndoManager {
    private app: App;
    private undoStack: UndoAction[] = [];
    private redoStack: UndoAction[] = [];
    /** Callback fired after undo/redo so views can refresh */
    onAfterUndoRedo: (() => void) | null = null;

    constructor(app: App) {
        this.app = app;
    }

    // ─── Recording ──────────────────────────────────────────────

    /**
     * Record a scene update (field changes).
     * @param filePath  Scene file path
     * @param oldSnap   Snapshot of the scene **before** the update
     * @param newUpdates The partial updates being applied
     * @param label     Human-readable description
     * @param domain    Which domain ('scene' | 'character' | 'location')
     */
    recordUpdate(
        filePath: string,
        oldSnap: Record<string, unknown>,
        newUpdates: Record<string, unknown>,
        label?: string,
        domain: UndoDomain = 'scene'
    ): void {
        // Only store the fields that are actually changing
        const oldValues: Record<string, unknown> = {};
        for (const key of Object.keys(newUpdates)) {
            oldValues[key] = oldSnap[key];
        }

        this.push({
            type: 'update',
            domain,
            label: label || tr('Update {domain}', { domain: tr(domain) }),
            filePath,
            oldValues,
            newValues: { ...newUpdates },
        });
    }

    /**
     * Record a deletion.
     * @param filePath     File path
     * @param fileContent  Full markdown content of the file (so it can be restored)
     * @param label        Human-readable description
     * @param domain       Which domain ('scene' | 'character' | 'location')
     */
    recordDelete(filePath: string, fileContent: string, label?: string, domain: UndoDomain = 'scene'): void {
        this.push({
            type: 'delete',
            domain,
            label: label || tr('Delete {domain}', { domain: tr(domain) }),
            filePath,
            fileContent,
        });
    }

    /**
     * Record a creation.
     * @param filePath       Newly-created file path
     * @param fileContent    Content that was written
     * @param label          Human-readable description
     * @param domain         Which domain ('scene' | 'character' | 'location')
     */
    recordCreate(filePath: string, fileContent: string, label?: string, domain: UndoDomain = 'scene'): void {
        this.push({
            type: 'create',
            domain,
            label: label || tr('Create {domain}', { domain: tr(domain) }),
            filePath,
            createdContent: fileContent,
        });
    }

    // ─── Undo / Redo ────────────────────────────────────────────

    get canUndo(): boolean {
        return this.undoStack.length > 0;
    }

    get canRedo(): boolean {
        return this.redoStack.length > 0;
    }

    async undo(): Promise<boolean> {
        const action = this.undoStack.pop();
        if (!action) {
            new Notice(tr('Nothing to undo'));
            return false;
        }

        try {
            await this.applyReverse(action);
            this.redoStack.push(action);
            if (this.redoStack.length > MAX_STACK) this.redoStack.shift();
            new Notice(tr('Undo: {label}', { label: action.label }));
            this.onAfterUndoRedo?.();
            return true;
        } catch (e) {
            console.error('StoryLine: undo failed', e);
            new Notice(tr('Undo failed: {message}', { message: (e as Error).message }));
            return false;
        }
    }

    async redo(): Promise<boolean> {
        const action = this.redoStack.pop();
        if (!action) {
            new Notice(tr('Nothing to redo'));
            return false;
        }

        try {
            await this.applyForward(action);
            this.undoStack.push(action);
            if (this.undoStack.length > MAX_STACK) this.undoStack.shift();
            new Notice(tr('Redo: {label}', { label: action.label }));
            this.onAfterUndoRedo?.();
            return true;
        } catch (e) {
            console.error('StoryLine: redo failed', e);
            new Notice(tr('Redo failed: {message}', { message: (e as Error).message }));
            return false;
        }
    }

    /**
     * Clear all history (e.g. on project switch)
     */
    clear(): void {
        this.undoStack = [];
        this.redoStack = [];
    }

    // ─── Internal ───────────────────────────────────────────────

    private push(action: UndoAction): void {
        this.undoStack.push(action);
        if (this.undoStack.length > MAX_STACK) this.undoStack.shift();
        // A new action always clears the redo stack
        this.redoStack = [];
    }

    /**
     * Apply the *reverse* of an action (for undo).
     */
    private async applyReverse(action: UndoAction): Promise<void> {
        switch (action.type) {
            case 'update': {
                const file = this.app.vault.getAbstractFileByPath(action.filePath);
                if (!file || !(file instanceof TFile)) throw new Error(tr('File not found'));
                await this.applyUpdate(action, file, action.oldValues!, action.newValues!);
                break;
            }
            case 'delete': {
                // Re-create the deleted file
                if (!action.fileContent) throw new Error(tr('No saved content for undo-delete'));
                await this.ensureParentFolder(action.filePath);
                await this.app.vault.create(action.filePath, action.fileContent);
                break;
            }
            case 'create': {
                // Delete the created file
                const file = this.app.vault.getAbstractFileByPath(action.filePath);
                if (file && file instanceof TFile) {
                    await this.app.fileManager.trashFile(file);
                }
                break;
            }
        }
    }

    /**
     * Apply an action forward (for redo).
     */
    private async applyForward(action: UndoAction): Promise<void> {
        switch (action.type) {
            case 'update': {
                const file = this.app.vault.getAbstractFileByPath(action.filePath);
                if (!file || !(file instanceof TFile)) throw new Error(tr('File not found'));
                await this.applyUpdate(action, file, action.newValues!, action.oldValues!);
                break;
            }
            case 'delete': {
                // Delete the file again
                const file = this.app.vault.getAbstractFileByPath(action.filePath);
                if (file && file instanceof TFile) {
                    await this.app.fileManager.trashFile(file);
                }
                break;
            }
            case 'create': {
                // Re-create the file
                if (!action.createdContent) throw new Error(tr('No saved content for redo-create'));
                await this.ensureParentFolder(action.filePath);
                await this.app.vault.create(action.filePath, action.createdContent);
                break;
            }
        }
    }

    /**
     * Write `target` values to a file, moving it away from `current` values.
     *
     * Scenes keep `notes` in frontmatter, but characters and locations keep
     * them in the Markdown body, so those must be restored there instead.
     */
    private async applyUpdate(
        action: UndoAction,
        file: TFile,
        target: Record<string, unknown>,
        current: Record<string, unknown>
    ): Promise<void> {
        if (action.domain === 'scene') {
            await MetadataParser.updateFrontmatter(this.app, file, target as Partial<Scene>);
            return;
        }

        const { notes: targetNotes, ...fields } = target;
        const nextNotes = typeof targetNotes === 'string' ? targetNotes : '';
        const currentNotes = typeof current.notes === 'string' ? current.notes : '';
        const notesChanged = nextNotes !== currentNotes;

        if (notesChanged) {
            // Never overwrite text that was edited elsewhere after this action.
            const body = MetadataParser.extractBody(await this.app.vault.read(file));
            if (this.normalizeNotes(body) !== this.normalizeNotes(currentNotes)) {
                throw new Error(tr('Notes were changed outside this edit'));
            }
        }

        await MetadataParser.updateFrontmatter(this.app, file, fields as Partial<Scene>);

        if (notesChanged) {
            const content = await this.app.vault.read(file);
            const body = MetadataParser.extractBody(content);
            const header = content.slice(0, content.length - body.length).trimEnd();
            await this.app.vault.modify(file, `${header}\n${nextNotes ? '\n' + nextNotes : ''}`);
        }
    }

    /** Match the managers' body parsing so equal notes compare as equal. */
    private normalizeNotes(text: string): string {
        return text
            .replace(/[\u200B-\u200F\u2028-\u202F\uFEFF]/g, '')
            .replace(/\r\n/g, '\n')
            .trim();
    }

    private async ensureParentFolder(filePath: string): Promise<void> {
        const parts = filePath.split('/');
        parts.pop(); // remove filename
        if (parts.length === 0) return;
        const folder = parts.join('/');
        const existing = this.app.vault.getAbstractFileByPath(folder);
        if (!existing) {
            await this.app.vault.createFolder(folder);
        }
    }
}
/* eslint-enable @typescript-eslint/no-unnecessary-type-assertion -- end of file-wide suppression block opened at line 1 */
