# Using Marea as a student

This guide covers what to do in a few situations you may meet while working with Marea.
Marea speaks your interface language. Spanish is the default, and the messages below are
quoted as Marea shows them in Spanish. Run `marea` from your project folder, as your teacher
explained.

## Get into your class

Your teacher tells you which of these three ways your class uses. The first time you run
`marea`, it asks «¿Cómo quieres acceder?»:

- **School Google account.** Choose «Entrar con …» and sign in with your school account in the
  browser. Your teacher has listed your address or group for the class.
- **Class invitation code.** Choose «Crear mi cuenta con una invitación» and write the name your
  teacher will see, the code (for example `K7QM-3XPA-WN4C`, in capitals or not), the username
  you want and a password of at least 12 characters. Keep the username and password: you use
  them with «Iniciar sesión» from then on.
- **Account created by the school.** Your teacher gives you a username and a password. Choose
  «Iniciar sesión» and write them.

When the invitation code is refused, Marea tells you why and you run `marea` again:

- «Código no válido…»: check the code with your teacher; it may have been changed or disabled.
- «Este código ya no admite más altas…»: ask your teacher to allow more sign-ups or for a new code.
- «Ese usuario ya existe, elige otro…»: create your account again with a different username.

A code that is not written correctly is asked for again before anything is sent.

## Change how you sign in

Marea remembers your sign-in for each server and project folder. To choose a different method
next time, for example Google instead of a password, run this from the project folder:

```sh
marea logout
```

Marea answers «Sesión cerrada. La próxima vez que ejecutes marea podrás elegir cómo iniciar
sesión.» and does nothing else:

- It does not open the conversation.
- It does not contact the teacher's server.
- It keeps your session, so your work and history stay as they were.

Running it again when you are already signed out is harmless. The next time you run `marea`,
it asks how you want to sign in.

## Marea says you are not in the project's root folder

Marea records the changes of one project. Your project's root is the folder where its Git
repository starts. If you run Marea from a folder inside that project, Marea shows both
folders:

> Marea debe ejecutarse desde la carpeta raíz de tu proyecto. Estás en `X`, pero el
> repositorio Git empieza en `Y`.

Choose one of the two options:

- **Salir** is the default and usually the right choice. Run the `cd` command that Marea
  shows, which takes you to the root folder, and start `marea` again.
- **Crear un repositorio nuevo en `X`** makes the current folder a separate project. Choose
  it only when this folder really is a different project from the one around it.

If Marea adds that the repository covers your home folder, that repository was probably
created by mistake. Ask your teacher before you delete anything.

## Approve several actions in one turn

Sometimes the tutor asks to do several things at once, for example to run two commands.
Marea then asks about each action in order:

- The title shows where you are, for example «Acción 1 de 3».
- Under **Después:** Marea lists the actions that follow.

For each action you can:

- **Autorizar** (key `Y`) to approve this action only.
- **Rechazar** (key `N`) to reject this action and, if you want, say why. Rejecting one action
  does not cancel the others; Marea still asks about the rest.
- **Autorizar todas** (key `A`) to approve this action and every remaining action of the same
  group. Questions the tutor asks you are still shown.

Read the list under **Después:** before you choose **Autorizar todas**. Commands run with your
own permissions on your computer.

## Commands that keep running

Some commands never finish on their own, such as a web server. The tutor can leave them running
in the background and keep talking to you. If it does not, Marea gives you back the conversation
after 30 seconds without stopping the command. Press **Esc** at any time to stop waiting: it
stops only the command the tutor was waiting for. A small note shows how many commands are still
running, and all of them are closed when you leave Marea.

## Continuing a session

If you close Marea without `/exit`, your session stays open for 4 hours. The next time you start
Marea in the same project, it asks whether to continue that session or start a new one. Press
Enter to continue. Starting a new one closes the earlier session, which your teacher keeps.

You can also continue on another computer. Open the same project there, sign in and start Marea:
it recovers the whole conversation from your teacher's server. Your project files are not
copied, so bring them yourself. A session belongs to the last computer where you opened it, and
the other one tells you so if you keep writing there. If an answer was interrupted, Marea asks
the tutor for it again.

## The token line (`/usage`)

Type `/usage` (or `/uso`) to show or hide a line at the bottom right, under the message box:

```text
↑2.4k ↓21 0.9%/262k
```

- `↑` is the text sent to the model during this session, in tokens.
- `↓` is the text the model wrote back during this session.
- The percentage shows how much of the model's capacity the latest request used, out of the
  total after the slash. It appears only when your teacher's server reports that capacity.

Marea remembers whether you leave the line on. The counts are kept when you close Marea and
resume the same session. The line never shows costs or class limits.

## When Marea shows an error

Marea retries a failed step on its own up to two times before it shows you anything. If it
still shows an error:

1. Type `/retry` to continue the same turn from where it stopped. Your message is not repeated.
2. If the error comes back, tell your teacher the time it happened. The teacher already has the
   technical detail in the dashboard, so you do not need to copy it.

`/details` shows that technical detail on your screen, together with the path of a local copy
kept on your computer. You only need it if your teacher asks for it.

## Report a problem

When Marea does not start or something goes wrong and you do not know how to fix it, prepare a
problem report instead of taking screenshots. Run this from the project folder, with what
happened in quotes:

```sh
marea report "no he podido iniciar"
```

`marea-report "no he podido iniciar"` does the same. It works even when Marea itself cannot
start: it never opens the conversation, never checks for updates and never starts the agent.

Without a message, Marea suggests how to add one and asks whether you want to write it now
(«Sí, escribir un mensaje» is the default). Choosing «No, enviarlo sin mensaje» asks you to
confirm, because a message helps a lot to find the problem. In a terminal where Marea cannot
ask, such as a script, add `--no-message` to send the report without one.

Marea then:

1. Collects everything about Marea on this computer: your session and conversation, the
   messages waiting to be sent, all of Marea's logs, the installation's settings and
   launchers, your system and the teacher's server answer. Marea's own tokens and the values
   of credential variables are always removed first; other passwords and keys are removed when
   they are written in a recognizable way (see [SECURITY.md](SECURITY.md)), so do not paste
   other credentials into the conversation.
2. Saves the report and shows where, for example «Informe guardado en
   …/student-state/reports/marea-report-….json». Only the 10 newest reports are kept. When that
   folder cannot be written, it saves the report in the current folder and warns you: the
   report contains your conversation, so do not commit it to Git or share it publicly.
3. Sends it to your teacher's server. With your session signed in for this project, the teacher
   sees it is yours («Informe enviado al profesor junto con tu sesión»); otherwise it arrives
   without your name.

When a report is larger than what the server accepts from anyone, Marea leaves out the
content of the least useful files from what it sends (the saved file stays complete) and says
so. When the report cannot be sent, because the server is not
reachable, is an older version, is busy, has received too many reports, already holds many
recent reports from you (then try another day), the connection is too slow or the server
refuses it, Marea says why and how to send the saved file again later. It never retries on its
own:

```sh
marea report --send "<path shown by Marea>"
```

You can also give that file to your teacher. A report too large to send is only saved.
