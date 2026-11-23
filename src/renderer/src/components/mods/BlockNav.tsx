import { useNavigate } from 'react-router-dom';
import { BlockButton } from '@/components/ui';
import type { BlockButtonProps } from '@/components/ui';

/** A block button that goes to another screen ("Connect Nexus Mods / Takes 30 seconds!" → Settings). */
export function BlockNav({ to, ...rest }: Omit<BlockButtonProps, 'onClick' | 'asChild' | 'children'> & { to: string }) {
    const navigate = useNavigate();
    return <BlockButton {...rest} onClick={() => navigate(to)} />;
}
