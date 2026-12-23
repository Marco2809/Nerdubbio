import { Toaster as Sonner } from "sonner";

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      theme="dark"
      position="bottom-center"
      expand
      gap={10}
      visibleToasts={3}
      closeButton
      offset="1rem"
      mobileOffset={{
        bottom: "calc(5.25rem + env(safe-area-inset-bottom, 0px))",
      }}
      className="toaster group font-body!"
      style={{ "--width": "min(100vw - 2rem, 26rem)" } as React.CSSProperties}
      toastOptions={{
        unstyled: true,
        classNames: {
          // «!» dove serve vincere sul foglio di stile che sonner inserisce da solo.
          toast:
            "font-body nerdubbio-toast group toast relative flex w-full items-center gap-3 rounded-2xl bg-foreground py-3 pl-4 pr-12 text-background shadow-[0_12px_32px_#0a051aaa]",
          title: "font-semibold leading-snug",
          description: "mt-0.5 text-sm leading-snug text-background!",
          content: "flex-1 min-w-0",
          icon: "shrink-0 empty:hidden",
          actionButton:
            "ml-auto min-h-11 shrink-0 rounded-xl px-2 font-bold text-electric underline underline-offset-4",
          cancelButton: "min-h-11 shrink-0 rounded-xl px-2 font-semibold",
          closeButton:
            "absolute! top-1/2! right-0.5! left-auto! grid! size-11! -translate-y-1/2! transform-none! place-items-center border-0! bg-transparent! text-background! [&_svg]:size-5",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
