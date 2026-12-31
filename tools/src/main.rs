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
mod stage003;
mod util;

#[derive(Parser)]
#[command(name = "dev-tools", version, about = "Project utility toolbox")]
struct Cli {
    #[arg(long, global = true, value_name = "PATH")]
    repo: Option<PathBuf>,
    #[command(subcommand)]
    command: Option<Command>,
}

#[derive(Subcommand)]
enum Command {
    /// Start the full app (databases, NATS, microservices, HealOps backend, and web UI)
    Up {
        #[arg(long, default_value_t = 300)]
        readiness_timeout: u64,
    },
    /// Stop local Docker infrastructure
    Down,
    Bootstrap(BootstrapCommand),
    Git(GitCommand),
    Platform(PlatformCommand),
    Healops(HealopsCommand),
    Microservices(MicroservicesCommand),
    Network(NetworkCommand),
    Observability(ObservabilityCommand),
    Quality(QualityCommand),
    Repo(RepoCommand),
    Ml(MlCommand),
}

#[derive(Args)]
struct BootstrapCommand {
    #[command(subcommand)]
    command: BootstrapAction,
}

#[derive(Subcommand)]
enum BootstrapAction {
    Init,
    InitMicroservices,
    JwtKeygen {
        #[arg(long, default_value = ".secrets/microservices-auth-private-key.pem")]
        private_key: PathBuf,
        #[arg(long, default_value = ".secrets/microservices-auth-public-key.pem")]
        public_key: PathBuf,
    },
}

#[derive(Args)]
struct GitCommand {
    #[command(subcommand)]
    command: GitAction,
}

#[derive(Subcommand)]
enum GitAction {
    Commit,
    CommitMetrics {
        #[arg(long)]
        message: String,
    },
    Sync,
}

#[derive(Args)]
struct PlatformCommand {
    #[command(subcommand)]
    command: PlatformAction,
}

#[derive(Subcommand)]
enum PlatformAction {
    Start {
        #[arg(long, default_value_t = 300)]
        readiness_timeout: u64,
    },
}

#[derive(Args)]
struct HealopsCommand {
    #[command(subcommand)]
    command: HealopsAction,
}

#[derive(Subcommand)]
enum HealopsAction {
    StartRust,
}

#[derive(Args)]
struct MicroservicesCommand {
    #[command(subcommand)]
    command: MicroservicesAction,
}

#[derive(Args)]
struct NetworkCommand {
    #[command(subcommand)]
    command: NetworkAction,
}

#[derive(Subcommand)]
enum NetworkAction {
    Start {
        #[arg(long)]
        database_container: String,
        #[arg(long, default_value = "Ubuntu")]
        wsl_distribution: String,
    },
    Status,
}

#[derive(Subcommand)]
enum MicroservicesAction {
    Start {
        #[arg(value_enum)]
        service: Service,
        #[arg(long, default_value_t = 0)]
        postgres_port: u16,
    },
    Build {
        #[arg(long, default_value = "Ubuntu")]
        wsl_distribution: String,
    },
    Deploy(DeployArgs),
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
    #[arg(long, default_value = "Ubuntu")]
    wsl_distribution: String,
    #[arg(long, default_value_t = 55436, value_parser = clap::value_parser!(u16).range(1024..=65535))]
    postgres_port: u16,
    #[arg(long, default_value = "")]
    container_suffix: String,
    #[arg(long)]
    port_forward_state: Option<PathBuf>,
    #[arg(long)]
    enable_evaluation_faults: bool,
}

#[derive(Args)]
struct PortsArgs {
    #[arg(value_enum)]
    action: PortAction,
    #[arg(long, default_value = "Ubuntu")]
    wsl_distribution: String,
    #[arg(long)]
    state_path: PathBuf,
    #[arg(long, default_value = "")]
    container_suffix: String,
}

#[derive(Clone, Copy, ValueEnum)]
enum PortAction {
    Ensure,
    Remove,
}

#[derive(Args)]
struct ObservabilityCommand {
    #[command(subcommand)]
    command: ObservabilityAction,
}

#[derive(Subcommand)]
enum ObservabilityAction {
    Prometheus {
        #[arg(long)]
        executable: PathBuf,
        #[arg(long, default_value_t = 8080)]
        aiops_port: u16,
    },
    Grafana {
        #[arg(long)]
        executable: PathBuf,
        #[arg(long, default_value_t = 3000)]
        port: u16,
        #[arg(long, default_value = "http://127.0.0.1:9090")]
        prometheus_url: String,
    },
}

#[derive(Args)]
struct QualityCommand {
    #[command(subcommand)]
    command: QualityAction,
}

#[derive(Subcommand)]
enum QualityAction {
    Contracts,
    /// Check local development tool availability without changing the machine.
    Doctor,
    /// Check relative links in repository Markdown documents.
    DocsCheck,
    /// Select quality checks from tracked and untracked changed files.
    Changed {
        /// Print the selected checks without executing them.
        #[arg(long)]
        dry_run: bool,
    },
    Stage003 {
        #[arg(long, value_enum, default_value_t = Viewport::Desktop)]
        viewport: Viewport,
        #[arg(long, value_enum, default_value_t = Scenario::Events)]
        scenario: Scenario,
        #[arg(long)]
        include_accessibility: bool,
        #[arg(long)]
        prometheus_executable: Option<PathBuf>,
    },
    FaultChecks {
        #[arg(long, default_value = "Ubuntu")]
        wsl_distribution: String,
        #[arg(long, value_enum, default_value_t = FaultScenario::All)]
        scenario: FaultScenario,
    },
}

#[derive(Args)]
struct RepoCommand {
    #[command(subcommand)]
    command: RepoAction,
}

#[derive(Subcommand)]
enum RepoAction {
    /// Print the repository map or context for one file.
    Context {
        #[arg(long, value_name = "PATH")]
        file: Option<PathBuf>,
        #[arg(long, default_value_t = 24_000)]
        max_bytes: usize,
    },
    /// Summarize the current branch and working tree for task handoff.
    Status,
}

#[derive(Clone, Copy, Debug, ValueEnum)]
enum Viewport {
    Desktop,
    Mobile,
    Both,
}

#[derive(Clone, Copy, ValueEnum)]
enum Scenario {
    Events,
    Signals,
    Network,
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
struct MlCommand {
    #[command(subcommand)]
    command: MlAction,
}

#[derive(Subcommand)]
enum MlAction {
    Colab(ColabCommand),
}

#[derive(Args)]
struct ColabCommand {
    #[command(subcommand)]
    command: ColabAction,
}

#[derive(Subcommand)]
enum ColabAction {
    Doctor,
    Setup,
    Revoke,
    Auth {
        #[arg(long)]
        login: bool,
    },
    Run {
        #[arg(long, default_value = "ml")]
        session: String,
        #[arg(long)]
        run_id: Option<String>,
        #[arg(long)]
        create_session: bool,
        #[arg(long, value_parser = ["T4", "L4", "G4", "H100", "A100"])]
        gpu: Option<String>,
        #[arg(long)]
        high_mem: bool,
    },
    Status {
        #[arg(long)]
        run_id: String,
    },
    Resume {
        #[arg(long)]
        run_id: String,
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
        println!("HealOps · dev-tools");
        println!(
            "  1) Prender toda la app (BD, NATS, archivos, Prometheus, microservicios, backend y web)"
        );
        println!("  2) Apagar contenedores Docker (preserva volúmenes y datos)");
        println!("  3) Commit y push");
        println!("  4) Estado del repositorio");
        println!("  0) Salir");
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
            GitAction::CommitMetrics { message } => git_tools::commit_metrics(&repo, &message)?,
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
            QualityAction::Stage003 {
                viewport,
                scenario,
                include_accessibility,
                prometheus_executable,
            } => stage003::run(
                &repo,
                viewport,
                scenario,
                include_accessibility,
                prometheus_executable.as_deref(),
            )?,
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
