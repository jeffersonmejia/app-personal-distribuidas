#[cfg(feature = "agent-grpc")]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root = std::path::PathBuf::from(std::env::var("CARGO_MANIFEST_DIR")?);
    let include = root.join("../contracts/agent/v1");
    let protocol = include.join("agent.proto");
    println!("cargo:rerun-if-changed={}", protocol.display());
    tonic_prost_build::configure()
        .build_client(true)
        .build_server(true)
        .compile_protos(&[protocol], &[include])?;
    Ok(())
}

#[cfg(not(feature = "agent-grpc"))]
fn main() {}
