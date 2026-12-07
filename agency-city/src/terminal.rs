use crate::events::Event;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::broadcast::Sender;

/// Run one shell command inside the work site and stream its output to every
/// connected browser over the websocket.
///
/// Everything here is local: the command runs on this machine, in the work
/// site folder, with no provider involved.
pub async fn run(tx: Sender<Event>, root: PathBuf, session_id: String, command: String) -> i32 {
    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.arg("/C").arg(&command);
        c
    } else {
        let mut c = Command::new("sh");
        c.arg("-c").arg(&command);
        c
    };
    cmd.current_dir(&root)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            let _ = tx.send(Event::Terminal {
                session_id: session_id.clone(),
                stream: "stderr".into(),
                text: format!("could not start command: {e}"),
            });
            let _ = tx.send(Event::TerminalEnd {
                session_id,
                exit_code: -1,
            });
            return -1;
        }
    };

    let out = child.stdout.take();
    let err = child.stderr.take();

    let tx1 = tx.clone();
    let sid1 = session_id.clone();
    let pump_out = tokio::spawn(async move { pump(out, tx1, sid1, "stdout").await });
    let tx2 = tx.clone();
    let sid2 = session_id.clone();
    let pump_err = tokio::spawn(async move { pump(err, tx2, sid2, "stderr").await });

    let status = match tokio::time::timeout(Duration::from_secs(120), child.wait()).await {
        Ok(Ok(s)) => s.code().unwrap_or(0),
        Ok(Err(e)) => {
            let _ = tx.send(Event::Terminal {
                session_id: session_id.clone(),
                stream: "stderr".into(),
                text: format!("command failed: {e}"),
            });
            -1
        }
        Err(_) => {
            let _ = child.kill().await;
            let _ = tx.send(Event::Terminal {
                session_id: session_id.clone(),
                stream: "stderr".into(),
                text: "timed out after 120s — command stopped".into(),
            });
            124
        }
    };
    let _ = pump_out.await;
    let _ = pump_err.await;
    let _ = tx.send(Event::TerminalEnd {
        session_id,
        exit_code: status,
    });
    status
}

async fn pump<R>(stream: Option<R>, tx: Sender<Event>, session_id: String, label: &'static str)
where
    R: AsyncRead + Unpin + Send + 'static,
{
    let Some(stream) = stream else { return };
    let mut reader = BufReader::new(stream);
    let mut buf = [0u8; 8192];
    loop {
        match reader.read(&mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let text = String::from_utf8_lossy(&buf[..n]).to_string();
                let _ = tx.send(Event::Terminal {
                    session_id: session_id.clone(),
                    stream: label.to_string(),
                    text,
                });
            }
        }
    }
}
