import type { ButtonHTMLAttributes } from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger';
  small?: boolean;
}

export function Button({
  variant = 'primary',
  small = false,
  type = 'button',
  className,
  ...rest
}: ButtonProps) {
  const classes = [
    'button',
    variant === 'secondary' ? 'button-secondary' : '',
    variant === 'danger' ? 'button-danger' : '',
    small ? 'button-small' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  return <button type={type} className={classes} {...rest} />;
}
