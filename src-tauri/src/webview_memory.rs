use std::{
    collections::HashMap,
    mem::size_of,
    sync::atomic::{AtomicU64, Ordering},
};

use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2, ICoreWebView2Environment8, ICoreWebView2_19, ICoreWebView2_2,
    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
};
use windows::Win32::{
    Foundation::{CloseHandle, HANDLE},
    System::{
        Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
            TH32CS_SNAPPROCESS,
        },
        ProcessStatus::{K32EmptyWorkingSet, K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
        Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_QUOTA},
    },
};
use windows_core::Interface;

// An input event invalidates trim work queued by a previous idle cycle.
static ACTIVITY: AtomicU64 = AtomicU64::new(0);
const WEBVIEW_RESIDENT_BUDGET: usize = 180 * 1024 * 1024;

struct ProcessHandle(HANDLE);

impl Drop for ProcessHandle {
    fn drop(&mut self) {
        // Each handle is returned by a Windows process or snapshot API and closed once.
        let _ = unsafe { CloseHandle(self.0) };
    }
}

pub(crate) fn set_idle(
    webview: tauri::Webview,
    idle: bool,
    trim_after_exam: bool,
) -> Result<(), String> {
    let generation = ACTIVITY.fetch_add(1, Ordering::AcqRel) + 1;
    webview
        .with_webview(move |platform| {
            if ACTIVITY.load(Ordering::Acquire) != generation {
                return;
            }
            // WebView COM interfaces stay on the UI thread. Only the process IDs cross threads.
            unsafe {
                let Ok(core) = platform.controller().CoreWebView2() else {
                    return;
                };
                if let Ok(memory) = core.cast::<ICoreWebView2_19>() {
                    let level = if idle {
                        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                    } else {
                        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                    };
                    let _ = memory.SetMemoryUsageTargetLevel(level);
                }
                if idle && trim_after_exam {
                    if let Some((browser, processes)) = webview_process_ids(&core) {
                        let _ = std::thread::Builder::new()
                            .name("exam-memory-cleanup".into())
                            .spawn(move || trim_if_over_budget(browser, &processes, generation));
                    }
                }
            }
        })
        .map_err(|error| error.to_string())
}

unsafe fn webview_process_ids(core: &ICoreWebView2) -> Option<(u32, Vec<u32>)> {
    unsafe {
        let mut browser = 0;
        core.BrowserProcessId(&mut browser).ok()?;
        let environment = core.cast::<ICoreWebView2_2>().ok()?.Environment().ok()?;
        let processes = environment
            .cast::<ICoreWebView2Environment8>()
            .ok()?
            .GetProcessInfos()
            .ok()?;
        let mut length = 0;
        processes.Count(&mut length).ok()?;
        let ids = (0..length)
            .filter_map(|index| {
                let process = processes.GetValueAtIndex(index).ok()?;
                let mut id = 0;
                process.ProcessId(&mut id).ok()?;
                u32::try_from(id).ok().filter(|pid| *pid != 0)
            })
            .collect();
        Some((browser, ids))
    }
}

fn trim_if_over_budget(browser: u32, ids: &[u32], generation: u64) {
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return;
        };
        let snapshot = ProcessHandle(snapshot);
        let mut entry = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut parents = HashMap::new();
        let mut next = Process32FirstW(snapshot.0, &mut entry);
        while next.is_ok() {
            parents.insert(entry.th32ProcessID, entry.th32ParentProcessID);
            next = Process32NextW(snapshot.0, &mut entry);
        }
        if parents.get(&browser) != Some(&std::process::id()) {
            return;
        }
        let mut total = 0usize;
        let mut handles = Vec::new();
        for &id in ids {
            let mut ancestor = id;
            for _ in 0..8 {
                if ancestor == browser {
                    break;
                }
                ancestor = parents.get(&ancestor).copied().unwrap_or(0);
            }
            if ancestor != browser {
                continue;
            }
            let Ok(handle) = OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SET_QUOTA,
                false,
                id,
            ) else {
                continue;
            };
            let handle = ProcessHandle(handle);
            let mut counters = PROCESS_MEMORY_COUNTERS::default();
            if K32GetProcessMemoryInfo(
                handle.0,
                &mut counters,
                size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            )
            .as_bool()
            {
                total = total.saturating_add(counters.WorkingSetSize);
                handles.push(handle);
            }
        }
        if total <= WEBVIEW_RESIDENT_BUDGET {
            return;
        }
        for handle in handles {
            if ACTIVITY.load(Ordering::Acquire) != generation {
                break;
            }
            // Release cold resident pages once. No hard working-set limit is imposed.
            let _ = K32EmptyWorkingSet(handle.0);
        }
    }
}
