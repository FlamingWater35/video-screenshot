fn main() {
    // The Windows linker needs the MSVC import library for `libmpv-2.dll`.
    // `scripts/setup-libmpv.ps1` generates it into `resources/`; when it is
    // absent `cargo check` still works, but `cargo build` cannot link.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let resources = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("resources");
        let import_lib = resources.join("mpv.lib");
        println!("cargo:rerun-if-changed={}", import_lib.display());
        if import_lib.exists() {
            println!("cargo:rustc-link-search=native={}", resources.display());
        } else {
            println!(
                "cargo:warning=mpv.lib not found in resources/; run scripts/setup-libmpv.ps1 before building"
            );
        }
    }

    tauri_build::build()
}
