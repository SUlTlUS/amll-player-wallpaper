fn main() {
    #[cfg(target_os = "windows")]
    {
        println!("cargo:rustc-link-lib=mfuuid");
        println!("cargo:rustc-link-lib=strmiids");
    }

    tauri_build::build();
}
