import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { DEFAULT_AI_SHARING, type AiStudyStore } from "./model";
import { deleteAiConversation, discardPendingAiStudyWrites, flushAiStudyWrites, loadAiStudyStore, saveAiConversation, setAiStudyMaintenanceBlocked } from "./storage";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: vi.fn() }));
afterEach(async () => { setAiStudyMaintenanceBlocked(false);discardPendingAiStudyWrites();await flushAiStudyWrites().catch(()=>undefined);vi.resetAllMocks(); });
describe("AI native persistence adapter", () => {
    it("preserves duplicate native records and blocks ambiguous deletion",async()=>{
        vi.mocked(invoke).mockRejectedValueOnce(new Error("AI 기록 ID 중복"));
        await expect(deleteAiConversation("duplicate-native")).rejects.toThrow("ID");
        expect(invoke).toHaveBeenCalledExactlyOnceWith("mutate_ai_study_record", { mutation: { kind: "delete_conversation", id: "duplicate-native" } });
    });
    it("commits deletion as one native save and preserves the old document on a rejected save",async()=>{
        const disk:AiStudyStore={version:1,conversations:[{id:"native-c",title:"대화",updatedAt:"2026-01-01",contextId:"ctx",messages:[],materials:[],sharing:DEFAULT_AI_SHARING}],drafts:[]};
        let fail=true;let saves=0;
        vi.mocked(invoke).mockImplementation(async(command,args)=>{
            if(command==="load_ai_study_store")return structuredClone(disk);
            const { mutation } = args as { mutation: { kind: string; id?: string; record?: AiStudyStore["conversations"][number] } };
            saves++;
            if (fail) throw new Error("native write failed");
            if (mutation.kind === "delete_conversation") disk.conversations = disk.conversations.filter(item => item.id !== mutation.id);
            if (mutation.kind === "save_conversation" && mutation.record) disk.conversations.unshift(structuredClone(mutation.record));
        });
        await expect(deleteAiConversation("native-c")).rejects.toThrow("native write failed");
        expect((await loadAiStudyStore()).conversations).toHaveLength(1);expect(saves).toBe(1);
        fail=false;await deleteAiConversation("native-c");expect(saves).toBe(2);expect(disk.conversations).toEqual([]);
        await saveAiConversation({id:"native-new",title:"새 대화",updatedAt:"2026-01-01",contextId:"new-ctx",messages:[],materials:[],sharing:DEFAULT_AI_SHARING},true);
        expect((await loadAiStudyStore()).conversations[0].id).toBe("native-new");
    });
});
