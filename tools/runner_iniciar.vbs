' Inicia o runner self-hosted do GitHub Actions sem janela (chamado pela tarefa "GitHub Actions runner - dashboard" no logon).
' O runner fica em C:\actions-runner; o run.cmd dele atende os jobs do workflow "Publicar dados".
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "C:\actions-runner"
sh.Run "cmd /c run.cmd", 0, False
