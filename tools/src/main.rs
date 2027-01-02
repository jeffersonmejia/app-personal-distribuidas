use clap::{Args, Parser, Subcommand, ValueEnum};
use std::path::PathBuf;

mod bootstrap;
mod colab;
mod docs_check;
mod git_tools;
mod network;
mod observability;
mod operations;
mod quality_changes;
mod repo_tools;
mod rootless;
mod util;

const EXAMPLES: &str = "\
Examples:
  tool                             Open the interactive workspace menu
  tool up                          Start databases, microservices, backend, and web UI
  tool down                        Stop local Docker containers while preserving volumes
  tool bootstrap init              Generate .env, local secrets, and JWT keys
  tool git commit                  Validate, commit staged changes, and push
  tool quality changed --dry-run   Preview quality checks for modified files
  tool repo status                 Summarize current branch and working tree";

#[derive(Parser)]
#[command(
    name = "tool",
    bin_name = "tool",
    version,
    disable_help_subcommand = true,
    about = "HealOps workspace CLI for local operations, Git workflows, and quality checks",
    after_help = EXAMPLES
)]
struct Cli {
    /// Override the repository root directory
    #[arg(long, global = true, value_name = "PATH")]
    repo: Option<PathBuf>,
    #[command(subcommand)]
    command: Option<Command>,
}

#[derive(Subcommand)]
enum Command {
    /// Start the full local stack including databases, NATS, microservices, HealOps backend, and web UI
    Up {
        /// Maximum seconds to wait for services to report ready
        #[arg(long, default_value_t = 300)]
        readiness_timeout: u64,
    },
    /// Stop local Docker containers while preserving named volumes and data
    Down,
    /// Initialize local environment files, secrets, and JWT signing keys
    Bootstrap(BootstrapCommand),
    /// Run validated Git commit and branch synchronization workflows
    Git(GitCommand),
    /// Manage the core local platform without the web client
    Platform(PlatformCommand),
    /// Run HealOps backend operations
    Healops(HealopsCommand),
    /// Run, build, deploy, and manage ports for the Java microservices
    Microservices(MicroservicesCommand),
    /// Manage the local Traefik and CrowdSec protection stack
    Network(NetworkCommand),
    /// Launch local Prometheus and Grafana executables
    Observability(ObservabilityCommand),
    /// Run contract validation, environment diagnostics, link checks, and fault checks
    Quality(QualityCommand),
    /// Inspect repository structure, scoped context, and working tree status
    Repo(RepoCommand),
    /// Run optional machine learning workflows
    Ml(MlCommand),
}

#[derive(Args)]
#[command(disable_help_subcommand = true)]
struct BootstrapCommand {
    #[command(subcommand)]
    command: BootstrapAction,
}

#[derive(Subcommand)]
enum BootstrapAction {
    /// Generate .env, local secrets, and RSA JWT key pair for a new workspace
    Init,
    /// Create only missing microservices secrets without overwriting existing files
    InitMicroservices,
    /// Generate an RSA JWT signing key pair at the specified paths
    JwtKeygen {
        /// Output path for the private PEM key
        #[arg(long, default_value = ".secrets/microservices-auth-private-key.pem")]
        private_key: PathBuf,
        /// Output path for the public PEM key
        #[arg(long, default_value = ".secrets/microservices-auth-public-key.pem")]
        public_key: PathBuf,
    },
}

#[derive(Args)]
#[command(disable_help_subcommand = true)]
struct GitCommand {
    #[command(subcommand)]
    command: GitAction,
}

#[derive(Subcommand)]
enum GitAction {
    /// Validate a Conventional Commit message, commit staged files, and push
    Commit,
    /// Fetch, rebase dev onto origin/dev, and push a clean working tree
    Sync,
}

#[derive(Args)]
#[command(disable_help_subcommand = true)]
struct PlatformCommand {
    #[command(subcommand)]
    command: PlatformAction,
}

#[derive(Subcommand)]
enum PlatformAction {
    /// Start databases, observability containers, microservices, and the HealOps backend
    Start {
        /// Maximum seconds to wait for services to report ready
        #[arg(long, default_value_t = 300)]
        readiness_timeout: u64,
    },
}

#[derive(Args)]
#[command(disable_help_subcommand = true)]
struct HealopsCommand {
    #[command(subcommand)]
    command: HealopsAction,
}

#[derive(Subcommand)]
enum HealopsAction {
    /// Start required backing containers and run the HealOps Rust server
    StartRust,
}

#[derive(Args)]
#[command(disable_help_subcommand = true)]
struct MicroservicesCommand {
    #[command(subcommand)]
    command: MicroservicesAction,
}

#[derive(Args)]
#[command(disable_help_subcommand = true)]
struct NetworkCommand {
    #[command(subcommand)]
    command: NetworkAction,
}

#[derive(Subcommand)]
enum NetworkAction {
    /// Start the local protection Compose project against a running PostgreSQL container
    Start {
        /// Name of the running PostgreSQL container to attach
        #[arg(long)]
        database_container: String,
        /// WSL distribution hosting the workload Docker images
        #[arg(long, default_value = "Ubuntu")]
        wsl_distribution: String,
    },
    /// Show container status for the local protection Compose project
    Status,
}

#[derive(Subcommand)]
enum MicroservicesAction {
    /// Start a single microservice locally with its PostgreSQL instance
    Start {
        /// Target microservice name
        #[arg(value_enum)]
        service: Service,
        /// Override PostgreSQL port; defaults to LAB_POSTGRES_PORT or 55433
        #[arg(long, default_value_t = 0)]
        postgres_port: u16,
    },
    /// Build local Docker images for Auth, Products, and Orders in WSL
    Build {
        /// WSL distribution running rootless Docker
        #[arg(long, default_value = "Ubuntu")]
        wsl_distribution: String,
    },
    /// Deploy microservices containers in WSL rootless Docker
    Deploy(DeployArgs),
    /// Ensure or remove RootlessKit loopback port mappings
    Ports(PortsArgs),
}

#[derive(Clone, Copy, ValueEnum)]
enum Service {
    Auth,
    Products,
    Orders,
}

#[derive(Args)]
struct DeployArgs {
    /// WSL distribution running rootless Docker
    #[arg(long, default_value = "Ubuntu")]
    wsl_distribution: String,
    /// Host port for the microservices PostgreSQL instance
    #[arg(long, default_value_t = 55436, value_parser = clap::value_parser!(u16).range(1024..=65535))]
    postgres_port: u16,
    /// Optional container name suffix starting with a hyphen
    #[arg(long, default_value = "")]
    container_suffix: String,
    /// Path to store RootlessKit loopback port ownership state
    #[arg(long)]
    port_forward_state: Option<PathBuf>,
    /// Enable evaluation fault-injection endpoints on Products
    #[arg(long)]
    enable_evaluation_faults: bool,
}

#[derive(Args)]
struct PortsArgs {
    /// Operation to apply to loopback port mappings
    #[arg(value_enum)]
    action: PortAction,
    /// WSL distribution running rootless Docker
    #[arg(long, default_value = "Ubuntu")]
    wsl_distribution: String,
    /// JSON file tracking owned port mappings
    #[arg(long)]
    state_path: PathBuf,
    /// Optional deployment suffix matching the target containers
    #[arg(long, default_value = "")]
    container_suffix: String,
}

#[derive(Clone, Copy, ValueEnum)]
enum PortAction {
    Ensure,
    Remove,
}

#[derive(Args)]
#[command(disable_help_subcommand = true)]
struct ObservabilityCommand {
    #[command(subcommand)]
    command: ObservabilityAction,
}

#[derive(Subcommand)]
enum ObservabilityAction {
    /// Start a local Prometheus binary configured for HealOps
    Prometheus {
        /// Path to the local Prometheus executable
        #[arg(long)]
        executable: PathBuf,
        /// Port where the HealOps server exposes metrics
        #[arg(long, default_value_t = 8080)]
        aiops_port: u16,
    },
    /// Start a local Grafana binary with provisioned HealOps dashboards
    Grafana {
        /// Path to the local Grafana executable
        #[arg(long)]
        executable: PathBuf,
        /// Local port for the Grafana HTTP server
        #[arg(long, default_value_t = 3000)]
        port: u16,
        /// Prometheus datasource URL
        #[arg(long, default_value = "http://127.0.0.1:9090")]
        prometheus_url: String,
    },
}

#[derive(Args)]
#[command(disable_help_subcommand = true)]
struct QualityCommand {
    #[command(subcommand)]
    command: QualityAction,
}

#[derive(Subcommand)]
enum QualityAction {
    /// Validate OpenAPI YAML contracts across HealOps and microservices
    Contracts,
    /// Check local development tool availability without changing the machine
    Doctor,
    /// Verify relative links across repository Markdown documents
    DocsCheck,
    /// Select and run quality checks based on tracked and untracked changes
    Changed {
        /// Print the selected checks without executing them
        #[arg(long)]
        dry_run: bool,
    },
    /// Execute microservices fault-injection verification scenarios
    FaultChecks {
        /// WSL distribution running the verification containers
        #[arg(long, default_value = "Ubuntu")]
        wsl_distribution: String,
        /// Fault scenario to execute
        #[arg(long, value_enum, default_value_t = FaultScenario::All)]
        scenario: FaultScenario,
    },
}

#[derive(Args)]
#[command(disable_help_subcommand = true)]
struct RepoCommand {
    #[command(subcommand)]
    command: RepoAction,
}

#[derive(Subcommand)]
enum RepoAction {
    /// Print the repository map or scoped context for a single file
    Context {
        /// Repository-relative file path to inspect
        #[arg(long, value_name = "PATH")]
        file: Option<PathBuf>,
        /// Maximum output size in bytes
        #[arg(long, default_value_t = 24_000)]
        max_bytes: usize,
    },
    /// Summarize the current branch and working tree
    Status,
}

#[derive(Clone, Copy, PartialEq, ValueEnum)]
enum FaultScenario {
    All,
    ContainerStop,
    Latency,
    Http5xx,
    Dependency,
    CpuPressure,
}

#[derive(Args)]
#[command(disable_help_subcommand = true)]
struct MlCommand {
    #[command(subcommand)]
    command: MlAction,
}

#[derive(Subcommand)]
enum MlAction {
    /// Orchestrate remote Google Colab training and evaluation runs
    Colab(ColabCommand),
}

#[derive(Args)]
#[command(disable_help_subcommand = true)]
struct ColabCommand {
    #[command(subcommand)]
    command: ColabAction,
}

#[derive(Subcommand)]
enum ColabAction {
    /// Verify local Colab CLI and WSL prerequisites
    Doctor,
    /// Configure Colab CLI authentication and workspace settings
    Setup,
    /// Revoke stored Colab authentication credentials
    Revoke,
    /// Check or refresh Google ADC authentication for Colab
    Auth {
        /// Start an interactive Google ADC login flow
        #[arg(long)]
        login: bool,
    },
    /// Launch a remote Colab training and evaluation run
    Run {
        /// Colab session name
        #[arg(long, default_value = "ml")]
        session: String,
        /// Explicit run identifier
        #[arg(long)]
        run_id: Option<String>,
        /// Create a new Colab session before running
        #[arg(long)]
        create_session: bool,
        /// Requested GPU accelerator tier
        #[arg(long, value_parser = ["T4", "L4", "G4", "H100", "A100"])]
        gpu: Option<String>,
        /// Request a high-memory Colab runtime
        #[arg(long)]
        high_mem: bool,
    },
    /// Inspect status and artifacts for an existing Colab run
    Status {
        /// Run identifier to inspect
        #[arg(long)]
        run_id: String,
    },
    /// Resume artifact collection for a finished or interrupted Colab run
    Resume {
        /// Run identifier to resume
        #[arg(long)]
        run_id: String,
        /// Skip notebook log export during resume
        #[arg(long)]
        no_log_export: bool,
    },
}

fn main() {
    if let Err(error) = run(Cli::parse()) {
        eprintln!("error: {error}");
        std::process::exit(1);
    }
}

fn interactive_menu(repo: &std::path::Path) -> Result<(), Box<dyn std::error::Error>> {
    use std::io::{self, Write};
    loop {
        println!();
        println!("HealOps tool");
        println!(
            "  1. Prender toda la app: BD, NATS, archivos, Prometheus, microservicios, backend y web"
        );
        println!("  2. Apagar contenedores Docker preservando volúmenes y datos");
        println!("  3. Commit y push");
        println!("  4. Estado del repositorio");
        println!("  0. Salir");
        print!("\nElige una opción [1]: ");
        io::stdout().flush()?;
        let mut choice = String::new();
        io::stdin().read_line(&mut choice)?;
        match choice.trim() {
            "" | "1" => {
                operations::start_full_app(repo, 300)?;
                break;
            }
            "2" => {
                operations::stop_platform(repo)?;
                break;
            }
            "3" => {
                git_tools::commit(repo)?;
                break;
            }
            "4" => {
                repo_tools::status(repo)?;
            }
            "0" | "q" | "Q" => break,
            other => println!("Opción no válida: {other}"),
        }
    }
    Ok(())
}

fn run(cli: Cli) -> Result<(), Box<dyn std::error::Error>> {
    let repo = util::repository_root(cli.repo)?;
    let Some(command) = cli.command else {
        return interactive_menu(&repo);
    };
    match command {
        Command::Up { readiness_timeout } => operations::start_full_app(&repo, readiness_timeout)?,
        Command::Down => operations::stop_platform(&repo)?,
        Command::Bootstrap(command) => match command.command {
            BootstrapAction::Init => bootstrap::initialize(&repo)?,
            BootstrapAction::InitMicroservices => bootstrap::initialize_microservices(&repo)?,
            BootstrapAction::JwtKeygen {
                private_key,
                public_key,
            } => bootstrap::generate_keypair(&repo, &private_key, &public_key)?,
        },
        Command::Git(command) => match command.command {
            GitAction::Commit => git_tools::commit(&repo)?,
            GitAction::Sync => git_tools::sync(&repo)?,
        },
        Command::Platform(command) => match command.command {
            PlatformAction::Start { readiness_timeout } => {
                operations::start_platform(&repo, readiness_timeout)?
            }
        },
        Command::Healops(command) => match command.command {
            HealopsAction::StartRust => operations::start_healops(&repo)?,
        },
        Command::Microservices(command) => match command.command {
            MicroservicesAction::Start {
                service,
                postgres_port,
            } => operations::start_microservice(&repo, service, postgres_port)?,
            MicroservicesAction::Build { wsl_distribution } => {
                operations::build_microservices(&repo, &wsl_distribution)?
            }
            MicroservicesAction::Deploy(args) => operations::deploy_microservices(&repo, args)?,
            MicroservicesAction::Ports(args) => rootless::manage_ports(&repo, args)?,
        },
        Command::Network(command) => match command.command {
            NetworkAction::Start {
                database_container,
                wsl_distribution,
            } => {
                network::start(&repo, &database_container, &wsl_distribution)?;
            }
            NetworkAction::Status => network::status(&repo)?,
        },
        Command::Observability(command) => match command.command {
            ObservabilityAction::Prometheus {
                executable,
                aiops_port,
            } => observability::start_prometheus(&repo, &executable, aiops_port)?,
            ObservabilityAction::Grafana {
                executable,
                port,
                prometheus_url,
            } => observability::start_grafana(&repo, &executable, port, &prometheus_url)?,
        },
        Command::Quality(command) => match command.command {
            QualityAction::Contracts => operations::validate_contracts(&repo)?,
            QualityAction::Doctor => quality_changes::doctor(&repo),
            QualityAction::DocsCheck => docs_check::run(&repo)?,
            QualityAction::Changed { dry_run } => quality_changes::run(&repo, dry_run)?,
            QualityAction::FaultChecks {
                wsl_distribution,
                scenario,
            } => operations::fault_checks(&repo, &wsl_distribution, scenario)?,
        },
        Command::Repo(command) => match command.command {
            RepoAction::Context { file, max_bytes } => {
                repo_tools::context(&repo, file.as_deref(), max_bytes)?
            }
            RepoAction::Status => repo_tools::status(&repo)?,
        },
        Command::Ml(command) => match command.command {
            MlAction::Colab(command) => match command.command {
                ColabAction::Doctor => colab::doctor()?,
                ColabAction::Setup => colab::setup()?,
                ColabAction::Revoke => colab::revoke()?,
                ColabAction::Auth { login } => colab::auth(login)?,
                ColabAction::Run {
                    session,
                    run_id,
                    create_session,
                    gpu,
                    high_mem,
                } => colab::run(
                    &repo,
                    &session,
                    run_id.as_deref(),
                    create_session,
                    gpu.as_deref(),
                    high_mem,
                )?,
                ColabAction::Status { run_id } => colab::status(&repo, &run_id, false, false)?,
                ColabAction::Resume {
                    run_id,
                    no_log_export,
                } => colab::status(&repo, &run_id, true, no_log_export)?,
            },
        },
    }
    Ok(())
}
