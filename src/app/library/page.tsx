"use client";

import React from "react";
import Sidebar from "@/components/Sidebar";
import LibraryView from "@/components/LibraryView";

export default function LibraryPage() {
  return (
    <div className="flex min-h-dvh bg-[#111111]">
      <Sidebar />
      <main className="flex-1 min-w-0 nuvio-shell-content px-4 py-6 sm:p-8">
        <div className="max-w-7xl mx-auto">
          <LibraryView />
        </div>
      </main>
    </div>
  );
}
