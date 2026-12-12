"use client";

/**
 * Thin wrapper around Google Picker for selecting an existing Drive
 * folder. This is what actually grants the app's drive.file-scoped token
 * access to a folder the user didn't create through the app — pasting a
 * folder ID directly does NOT do this; Google returns 404 for files it
 * never granted. Picker is also what makes that grant extend to files
 * later added to the folder, which is what makes an ongoing "drop
 * receipts here" inbox folder work at all.
 */

declare global {
  interface Window {
    gapi?: {
      load: (api: string, callback: () => void) => void;
    };
    google?: {
      picker: {
        PickerBuilder: new () => GooglePickerBuilder;
        DocsView: new (viewId?: unknown) => GooglePickerDocsView;
        ViewId: { FOLDERS: unknown };
        Action: { PICKED: string; CANCEL: string };
        Feature: { NAV_HIDDEN: unknown };
      };
    };
  }
}

interface GooglePickerDocsView {
  setIncludeFolders: (v: boolean) => GooglePickerDocsView;
  setSelectFolderEnabled: (v: boolean) => GooglePickerDocsView;
  setMimeTypes: (v: string) => GooglePickerDocsView;
}

interface GooglePickerBuilder {
  addView: (view: GooglePickerDocsView) => GooglePickerBuilder;
  setOAuthToken: (token: string) => GooglePickerBuilder;
  setDeveloperKey: (key: string) => GooglePickerBuilder;
  enableFeature: (feature: unknown) => GooglePickerBuilder;
  setCallback: (cb: (data: PickerResponse) => void) => GooglePickerBuilder;
  build: () => { setVisible: (v: boolean) => void };
}

interface PickerResponse {
  action: string;
  docs?: Array<{ id: string; name: string; mimeType: string }>;
}

let scriptLoadPromise: Promise<void> | null = null;

function loadGoogleApiScript(): Promise<void> {
  if (window.gapi) return Promise.resolve();
  if (scriptLoadPromise) return scriptLoadPromise;

  scriptLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://apis.google.com/js/api.js";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load Google API script"));
    document.body.appendChild(script);
  });
  return scriptLoadPromise;
}

let pickerLoadPromise: Promise<void> | null = null;

function loadPickerLibrary(): Promise<void> {
  if (window.google?.picker) return Promise.resolve();
  if (pickerLoadPromise) return pickerLoadPromise;

  pickerLoadPromise = loadGoogleApiScript().then(
    () =>
      new Promise<void>((resolve) => {
        window.gapi!.load("picker", () => resolve());
      })
  );
  return pickerLoadPromise;
}

export interface PickedFolder {
  id: string;
  name: string;
}

/** Opens Google Picker restricted to folder selection. Resolves with the
 * picked folder, or null if the user closed the picker without choosing. */
export async function pickDriveFolder(accessToken: string, apiKey: string): Promise<PickedFolder | null> {
  await loadPickerLibrary();
  const google = window.google;
  if (!google) throw new Error("Google Picker failed to load");

  return new Promise((resolve, reject) => {
    const view = new google.picker.DocsView(google.picker.ViewId.FOLDERS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true)
      .setMimeTypes("application/vnd.google-apps.folder");

    const picker = new google.picker.PickerBuilder()
      .addView(view)
      .setOAuthToken(accessToken)
      .setDeveloperKey(apiKey)
      .enableFeature(google.picker.Feature.NAV_HIDDEN)
      .setCallback((data: PickerResponse) => {
        if (data.action === google.picker.Action.PICKED) {
          const doc = data.docs?.[0];
          if (!doc) {
            reject(new Error("Picker returned no selection"));
            return;
          }
          resolve({ id: doc.id, name: doc.name });
        } else if (data.action === google.picker.Action.CANCEL) {
          resolve(null);
        }
      })
      .build();

    picker.setVisible(true);
  });
}
