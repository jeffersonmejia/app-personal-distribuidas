@echo off
setlocal
set "REPO_ROOT=%~dp0"
set "TOOL_EXE=%REPO_ROOT%tools\target\release\tool.exe"
if not exist "%TOOL_EXE%" (
    echo Building tool CLI... 1>&2
    cargo build --manifest-path "%REPO_ROOT%tools\Cargo.toml" --release
    if errorlevel 1 exit /b %errorlevel%
)
"%TOOL_EXE%" %*
exit /b %errorlevel%
